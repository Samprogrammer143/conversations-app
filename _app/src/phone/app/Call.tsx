// On the phone with Percy (Figma "Percy", row K): the call's own screen, the bar that stands for it
// anywhere else in the app, what was said on one, and the settings of calls.
import { useCallback, useEffect, useRef, useState } from "react";
import { callClock, dollars, voiceName, VOICES } from "../../percy/calls";
import type { PercyState } from "../../percy/types";
import { Icon } from "../../renderer/components/Icon";
import { Bird, CallWords, callsUsed, callWhen, useCallWords, VOICE_OPTIONS } from "../../renderer/features/Percy";
import { api } from "../../renderer/lib/api";
import { useStore } from "../../renderer/lib/store";
import { call, hangUp, loudness, mute, showCall, speaker, useCall } from "../call";
import { session, useBack, usePhone } from "../state";
import { native } from "../native";
import { Big, Cell, cls, Group, PageOf, PickCell, Round, Sheet, Switch } from "./kit";
import { useLive } from "./live";
import { useNav } from "./nav";
import { useNotify } from "./notify";

const KNOWS = "conversations.phone.called";
const toast = (text: string) => useStore.getState().toast({ text, icon: "alert" });
/** The PC the app works through, by name. */
export const herePc = () => {
  const s = session()?.state;
  return s?.pcs.find((p) => p.device === s.current)?.name ?? null;
};
const setVoice = (voice: string) => void api.percy.set({ voice }).catch(() => toast("That didn’t reach your PC. Try again."));
const VoiceCell = ({ s }: { s: PercyState }) => <PickCell title="Voice" value={s.settings.voice ?? VOICES[0]} options={VOICE_OPTIONS} display={voiceName(s.settings.voice ?? VOICES[0])} onPick={setVoice} />;

/** Before the first call: where his voice comes from and what it costs. Without a key: how to add one. */
export function CallSheet({ s, onClose }: { s: PercyState; onClose: () => void }) {
  const key = !!s.calls?.key;
  const go = () => {
    localStorage.setItem(KNOWS, "1");
    onClose();
    void call();
  };
  return (
    <Sheet
      title="Call Percy"
      sub={key ? "His voice comes from OpenAI, so what you both say on a call goes to them. It costs about 5 cents a minute, on your own key." : `His voice comes from OpenAI and needs a key of your own. Add it in Pigeon on ${herePc() ?? "your PC"}: Percy’s settings, Calls.`}
      onClose={onClose}
      foot={
        key ? (
          <>
            <Big onClick={onClose}>Not now</Big>
            <Big kind="accent" onClick={go}>
              Call
            </Big>
          </>
        ) : (
          <Big onClick={onClose}>OK</Big>
        )
      }
    >
      {key && (
        <Group>
          <VoiceCell s={s} />
          <Cell title="OpenAI key" value={`On ${herePc() ?? "your PC"}`} />
        </Group>
      )}
    </Sheet>
  );
}

/** The phone button was pressed: true when something has to be said first. */
export function startCall(s: PercyState): boolean {
  if (useCall.getState().phase !== "off") return void showCall(true), false;
  if (!s.calls) return toast("Update Pigeon on your PC to call Percy."), false;
  if (!s.calls.key || !localStorage.getItem(KNOWS)) return true;
  void call();
  return false;
}

/** "2:14", counting. */
function Clock({ since }: { since: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, []);
  return <>{callClock((Date.now() - since) / 1000)}</>;
}

export function CallScreen() {
  const open = useCall((c) => c.open && c.phase !== "off");
  return open ? <Screen /> : null;
}
function Screen() {
  const c = useCall();
  const looking = useLive((x) => !!x.percy?.call?.thinking) && c.phase === "on";
  const rings = useRef<HTMLDivElement>(null);
  // (Not unlocked: the call stays, and so does what "back" does.)
  const [kept, keep] = useState(0);
  const close = useCallback(() => void showCall(false).then((ok) => ok || keep((n) => n + 1)), [kept]);
  useBack(close);
  useEffect(() => {
    if (c.phase !== "on" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let at = 0;
    let loud = 0;
    const step = () => {
      loud += (loudness() - loud) * 0.25;
      rings.current?.style.setProperty("--loud", loud.toFixed(3));
      at = requestAnimationFrame(step);
    };
    step();
    return () => cancelAnimationFrame(at);
  }, [c.phase]);
  return (
    <section className="ph-call" role="dialog" aria-modal="true" aria-label="Call with Percy">
      <Round icon="chevron-down" size={22} label="Back to the app" onClick={close} />
      <div className="him" ref={rings}>
        {c.phase === "on" && !looking && (
          <>
            <i className="ring wide" />
            <i className="ring" />
          </>
        )}
        <Bird name={looking ? "peck" : "idle"} size={6} live centred />
      </div>
      <h1>Percy</h1>
      <p className="time" role={c.phase === "on" ? undefined : "status"}>
        {c.held ? (
          "On hold"
        ) : c.muted && c.phase === "on" ? (
          <>
            <Icon name="mic-off" size={14} />
            Muted
          </>
        ) : c.phase === "on" ? (
          <Clock since={c.since} />
        ) : c.his ? (
          "Connecting…"
        ) : (
          "Calling…"
        )}
      </p>
      <p className="doing" role="status">
        {looking && "Looking something up"}
      </p>
      <div className="do">
        <button type="button" className={cls(c.muted && "on")} aria-pressed={c.muted} onClick={() => mute(!c.muted)}>
          <span>
            <Icon name={c.muted ? "mic-off" : "mic"} size={28} />
          </span>
          {c.muted ? "Muted" : "Mute"}
        </button>
        <button type="button" className={cls(c.speaker && "on")} aria-pressed={c.speaker} onClick={() => speaker(!c.speaker)}>
          <span>
            <Icon name="volume-2" size={28} />
          </span>
          Speaker
        </button>
        <button type="button" className="hang" onClick={hangUp}>
          <span>
            <Icon name="phone-hang-up" size={28} />
          </span>
          Hang up
        </button>
      </div>
    </section>
  );
}

/** The call goes on while you look at something else (K5). */
export function CallBar() {
  const { phase, since, open, held, his } = useCall();
  if (phase === "off" || open) return null;
  return (
    <button type="button" className="ph-callbar" onClick={() => void showCall(true)}>
      <Icon name="phone" size={16} />
      <span className="t ellipsis">On the phone with Percy</span>
      <span className="v">{held ? "On hold" : phase === "on" ? <Clock since={since} /> : his ? "Connecting…" : "Calling…"}</span>
      <Icon name="chevron-right" size={14} />
    </button>
  );
}

/** What was said on a call. */
export function CallPage({ id }: { id: string }) {
  const m = useLive((x) => x.percy?.messages.find((y) => y.id === id));
  const words = useCallWords(id);
  const c = m?.call ?? words;
  return (
    <PageOf title="Your call" sub={c ? callWhen(c) : undefined} className="ph-percy ph-callpage">
      <CallWords call={words} />
    </PageOf>
  );
}

/** Calls: his voice, the key, what they came to. */
export function CallsPage() {
  const s = useLive((x) => x.percy);
  usePhone();
  const { allowed, fullScreen, allow } = useNotify();
  const pc = herePc();
  const change = (p: { calls?: boolean; callWhy?: boolean }) => void api.percy.set(p).catch(() => toast("That didn’t reach your PC. Try again."));
  const may = s?.settings.calls !== false;
  return (
    <PageOf title="Calls" sub="With Percy">
      {s?.calls?.key && s.settings.calls !== undefined && (
        <Group>
          <Cell title="Percy may call you" sub="When he thinks it can’t wait for a message" trailing={<Switch label="Percy may call you" on={may} onChange={(calls) => change({ calls })} />} />
          {may && <Cell title="Show why he’s calling" sub="Also on the lock screen" trailing={<Switch label="Show why he’s calling" on={s.settings.callWhy !== false} onChange={(callWhy) => change({ callWhy })} />} />}
          {may && allowed === false && <Cell title="Notifications are off" sub="Without them this phone can’t ring" end="go" onClick={() => void allow()} />}
          {may && allowed && !fullScreen && <Cell title="Full screen is off" sub="Android won’t light up the phone for his calls" end="go" onClick={() => void native?.openRingSettings()} />}
        </Group>
      )}
      {s?.calls ? (
        <Group label="On a call" note={s.calls.key ? "What you both say goes to OpenAI. The words stay in your chat with him, the sound isn’t kept." : `Add a key of your own in Pigeon on ${pc ?? "your PC"}: Percy’s settings, Calls.`}>
          <VoiceCell s={s} />
          <Cell title="OpenAI key" value={s.calls.key ? `On ${pc ?? "your PC"}` : "None yet"} />
          <Cell title="This month" sub={callsUsed(s.calls.seconds)} value={s.calls.seconds ? `About ${dollars(s.calls.seconds)}` : undefined} />
        </Group>
      ) : (
        <p className="ph-none">{s ? "Update Pigeon on your PC to call Percy." : "They show when a PC is on."}</p>
      )}
    </PageOf>
  );
}
export const openWords = (id: string) => useNav.getState().push({ k: "percy-call", id }, "percy");
