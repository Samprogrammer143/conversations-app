// "Now go to Home PC" (Figma S5), "Do the words match?" (S5b), and what else can happen: a No, a
// request that ran out, a wrong clock, and that PC gone for good (the recovery phrase).
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Pairing } from "../../../shared/guide";
import { Icon } from "../../components/Icon";
import { Button, Spinner } from "../../components/controls";
import { api } from "../../lib/api";
import { agoLong, howLong, plural } from "../../lib/format";
import { isMac, pcWord } from "../../lib/platform";
import { Foot, GuideActions, Heading, Problem, Words } from "./parts";
import type { StepProps } from "./steps";
import { usePairing } from "./use";

/** Which of the screens it is: one place, so nothing shows a request that can't be answered. */
export type KeysScreen = "wait-chats" | "looking" | "done" | "nothing" | "clock" | "declined" | "expired" | "words" | "confirmed" | "waiting";
export function keysScreen(p: Pairing | null, connected: boolean, now: number): KeysScreen {
  if (!connected) return "wait-chats";
  // (Until the first look at the repository nothing is known, whatever the status starts out as.)
  if (!p?.at) return "looking";
  if (p.joined) return "done";
  if (!p.othersHave) return "nothing";
  if (p.clockOff) return "clock";
  const j = p.join;
  if (j?.declined) return "declined";
  if (j && now > j.expires) return "expired";
  if (j?.code) return j.confirmed ? "confirmed" : "words";
  return "waiting";
}

export const holds = (t: Pairing["there"]) => {
  const a = [t?.passwords ? plural(t.passwords, "password") : null, t?.keys ? plural(t.keys, "API key") : null].filter(Boolean);
  return a.length ? a.join(" and ") : "passwords and API keys";
};
/** "14 minutes behind". */
export const clockSays = (off: number) => `${howLong(Math.abs(off))} ${off > 0 ? "behind" : "ahead"}`;

/** Whether the other PC shows the question: only said when it was there a moment ago, and has a Pigeon that shows it. */
export function whereItAsks(p: Pick<Pairing, "otherPc" | "otherSeen" | "otherOlder">, other: string, now: number): { older: boolean; says: string } {
  const seen = p.otherSeen ? `${other} was last seen ${agoLong(p.otherSeen, now)}.` : "";
  if (p.otherOlder) return { older: true, says: seen };
  if (p.otherSeen && now - Date.parse(p.otherSeen) < 10 * 60_000) return { older: false, says: `This comes up on ${possessive(other)} screen within a minute:` };
  return { older: false, says: `${seen} When it’s on, this shows on its screen:`.trim() };
}

/** What the other PC shows now, drawn as it is there (features/setup/PairingCard). */
function Picture({ name }: { name: string }) {
  return (
    <div className="pair-card picture" aria-hidden="true">
      <Icon name="lock" size={18} />
      <div>
        <div className="title">{name} wants your passwords and keys</div>
        <div className="what">It’s joining this workspace now. Is that you, setting it up?</div>
        <div className="buttons">
          <span className="btn btn-plain">Not me</span>
          <span className="btn btn-primary">Yes, it’s me</span>
        </div>
      </div>
    </div>
  );
}

export function KeysStep({ state, next, skip, back }: StepProps) {
  const p = usePairing();
  const [gone, setGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    // Looked at every few seconds for as long as this is on screen.
    void api.guide.pairing(true);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(tick);
      void api.guide.pairing(false);
    };
  }, []);
  const screen = keysScreen(p, state.connected, now);
  const act = async (fn: () => Promise<{ ok: boolean; err?: string }>) => {
    setBusy(true);
    setError(null);
    const r = await fn().catch(() => ({ ok: false, err: "Something went wrong. Try again." }));
    setBusy(false);
    if (!r.ok) setError(r.err ?? "That didn’t work. Try again.");
  };
  const ask = () => act(() => api.guide.ask());
  // This PC asks as soon as there's someone to ask; again only when you say.
  const asked = useRef(false);
  useEffect(() => {
    if (screen !== "waiting" || p?.join || asked.current) return;
    asked.current = true;
    void ask();
  }, [screen, p?.join]);
  // Here already, or nobody has any: on by itself.
  const moved = useRef(false);
  useEffect(() => {
    if ((screen !== "done" && screen !== "nothing") || moved.current) return;
    moved.current = true;
    next();
  }, [screen]);

  const other = p?.otherPc ?? `your other ${pcWord()}`;
  const skipIt = (
    <Button onClick={skip}>
      Skip for now
    </Button>
  );
  const problem = <Problem text={error ?? (p?.offline ? "GitHub can’t be reached right now. Pigeon keeps trying." : null)} />;
  if (gone && p && screen !== "done") return <Gone p={p} other={other} back={() => setGone(false)} skip={skip} />;
  if (screen === "wait-chats")
    return (
      <>
        <Heading title="Your passwords and keys">{state.download && state.download.phase !== "failed" ? "They come after your chats, which are still on their way." : "They come with your chats, which aren’t on this " + pcWord() + " yet."}</Heading>
        <GuideActions back={back}>{skipIt}</GuideActions>
        <Foot>Pigeon reminds you when they can be fetched.</Foot>
      </>
    );
  if (screen === "looking" || screen === "done" || screen === "nothing")
    return (
      <>
        <Heading title="Your passwords and keys">
          <Spinner size={14} /> Looking for them…
        </Heading>
        {problem}
        <GuideActions back={back}>{skipIt}</GuideActions>
      </>
    );
  if (screen === "clock")
    return (
      <>
        <Heading title={`This ${pcWord()}’s clock is wrong`}>{`It’s ${clockSays(p!.clockOff!)}, so ${other} can’t trust its request.`}</Heading>
        <div className="checklist">
          <div className="check-row">
            <Icon name="clock" className="plain" />
            <div className="text">
              <div className="t1">Set the time</div>
              <div className="t2">{isMac() ? "In System Settings, choose General, then Date & Time, and turn on Set time and date automatically." : "In Windows’ Settings, choose Time & language, then Date & time, and press Sync now."}</div>
            </div>
          </div>
        </div>
        {problem}
        <GuideActions back={back}>
          <Button kind="primary" disabled={busy} onClick={() => void ask()}>
            I’ve set it, ask again
          </Button>
          <Button kind="plain" onClick={skip}>
            Skip for now
          </Button>
        </GuideActions>
      </>
    );
  if (screen === "declined" || screen === "expired")
    return (
      <>
        <Heading title={screen === "declined" ? `${p!.join?.answeredBy ?? other} said no` : "That took a while"}>{screen === "declined" ? "Nothing was sent. If that was a mistake, ask again." : "The question is only good for ten minutes, to keep it safe."}</Heading>
        {problem}
        <GuideActions back={back}>
          <Button kind="primary" disabled={busy} onClick={() => void ask()}>
            Ask again
          </Button>
          <Button kind="plain" onClick={skip}>
            Skip for now
          </Button>
        </GuideActions>
      </>
    );
  if (screen === "words" || screen === "confirmed") {
    const from = p!.join!.answeredBy ?? other;
    return (
      <>
        <Heading title={screen === "words" ? "Do the words match?" : `Now press “They match” on ${from}`}>{screen === "words" ? `Look at ${from}. The same message now shows four words. They should be these:` : "Your passwords arrive a few seconds later."}</Heading>
        <Words code={p!.join!.code!} />
        {problem}
        <GuideActions>
          {screen === "words" && (
            <Button kind="primary" disabled={busy} onClick={() => void act(() => api.guide.wordsMatch(p!.join!.code!))}>
              They match
            </Button>
          )}
          <Button kind="plain" disabled={busy} onClick={() => void act(() => api.guide.stopAsking()).then(() => (asked.current = true))}>
            They’re different
          </Button>
        </GuideActions>
        <Foot>{screen === "words" ? `Then press “They match” on ${from} too. Your passwords arrive a few seconds later.` : `Waiting for ${from}…`}</Foot>
      </>
    );
  }
  // (Called off here: nothing is on the other PC's screen.)
  if (!p!.join && asked.current && !busy)
    return (
      <>
        <Heading title="Pigeon stopped asking">Different words can mean someone else was asking. Nothing was sent.</Heading>
        {problem}
        <GuideActions back={back}>
          <Button kind="primary" onClick={() => void ask()}>
            Ask again
          </Button>
          <Button kind="plain" onClick={skip}>
            Skip for now
          </Button>
        </GuideActions>
      </>
    );
  const asks = whereItAsks(p!, other, now);
  return (
    <>
      <Heading title={`Now go to ${other}`}>
        {asks.older ? (
          "It has an older Pigeon, which doesn’t ask by itself."
        ) : (
          <>
            Pigeon is asking there if this is you.
            <br />
            Press “Yes, it’s me”.
          </>
        )}
      </Heading>
      {asks.older ? (
        <div className="checklist">
          <div className="check-row">
            <Icon name="shield-check" className="plain" />
            <div className="text">
              <div className="t1">{`Let this ${pcWord()} in from its settings`}</div>
              <div className="t2">{`In Pigeon on ${other}, open Settings, then PCs & security. Under ${p!.thisPc}, press “Show the code”. ${asks.says}`.trim()}</div>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="now">{asks.says}</div>
          <Picture name={p!.thisPc} />
        </>
      )}
      {problem}
      <GuideActions back={back}>
        {skipIt}
        <Button kind="plain" onClick={() => setGone(true)}>
          {p!.otherPc ? `${p!.otherPc} isn’t on` : `I don’t have that ${pcWord()}`}
        </Button>
      </GuideActions>
      <Foot>{`This gets your ${holds(p!.there)}. ${JOINS()} Pigeon moves on by itself when you’ve pressed it.`}</Foot>
    </>
  );
}
const possessive = (name: string) => `${name}’s`;
/** Said before it happens: what is saved here goes to the others too. */
const JOINS = () => `Any you already saved on this ${pcWord()} join them, on your other PCs too.`;

/** The other PC isn't on, or isn't yours any more. */
function Gone({ p, other, back, skip }: { p: Pairing; other: string; back: () => void; skip: () => void }) {
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = words.trim().split(/\s+/).filter(Boolean).length;
  const use = async () => {
    setBusy(true);
    setError(null);
    const r = await api.guide.recovery(words.trim().toLowerCase().replace(/\s+/g, " ")).catch(() => ({ ok: false, err: "Something went wrong. Try again." }));
    setBusy(false);
    // (Right ones: the passwords come, and the setup goes on by itself.)
    if (!r.ok) setError(r.err ?? "Those words didn’t work. Check them, then try again.");
  };
  const Info = ({ icon, title, children }: { icon: string; title: string; children: ReactNode }) => (
    <div className="check-row">
      <Icon name={icon} className="plain" />
      <div className="text">
        <div className="t1">{title}</div>
        <div className="t2">{children}</div>
      </div>
    </div>
  );
  return (
    <>
      <Heading title={`Without ${other}`}>Your chats are fine either way. This is only about passwords and keys.</Heading>
      <div className="checklist">
        <Info icon="monitor" title={`Will ${other} be on again?`}>
          Then skip this for now. Pigeon reminds you, and asks there the next time.
        </Info>
        {p.recovery ? (
          <div className="check-row">
            <Icon name="key-round" className="plain" />
            <div className="text">
              <div className="t1">Have your recovery phrase?</div>
              <div className="t2">The 12 words you wrote down in Settings. {JOINS()}</div>
              <textarea aria-label="Your 12 words" rows={2} placeholder="Type or paste the 12 words, in order" value={words} spellCheck={false} disabled={busy} onChange={(e) => setWords(e.target.value)} />
            </div>
          </div>
        ) : (
          <Info icon="key-round" title="There’s no recovery phrase">
            Nobody made one for this workspace, so only a PC that has the passwords can pass them on.
          </Info>
        )}
        <Info icon="circle-alert" title="Neither?">
          {`Then ${holds(p.there)} saved on your other PCs can’t be opened here. Nobody can, not even Pigeon. You can save them again as you go.`}
        </Info>
      </div>
      <Problem text={error} />
      <GuideActions back={back}>
        {p.recovery && (
          <Button kind="primary" disabled={busy || count !== 12} onClick={() => void use()}>
            {busy && <Spinner size={12} />}
            Unlock
          </Button>
        )}
        <Button kind={p.recovery ? "plain" : "secondary"} onClick={skip}>
          Skip for now
        </Button>
      </GuideActions>
    </>
  );
}
