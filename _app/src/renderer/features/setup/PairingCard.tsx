// A new PC asks for this workspace's passwords and keys: the question over the main window (Figma
// S7), then the four words (S7b). Nothing leaves this PC before "They match" on both.
import { useEffect, useState } from "react";
import type { Pairing } from "../../../shared/guide";
import { Icon } from "../../components/Icon";
import { Button, Spinner } from "../../components/controls";
import { api } from "../../lib/api";
import { pcWord } from "../../lib/platform";
import { clockSays } from "./Keys";
import { Words } from "./parts";
import { usePairing } from "./use";

/** The request this PC can answer (one another PC is answering already isn't asked twice). */
export const asking = (p: Pairing | null) => (p?.joined ? (p.requests.find((r) => !r.answeredElsewhere) ?? null) : null);

export function PairingCard() {
  const p = usePairing();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState<number | null>(null);
  const r = asking(p);
  useEffect(() => setError(null), [r?.pcId, r?.code, r?.answered]);
  const clock = !r && p?.joined && p.untimely && p.clockOff ? p.clockOff : null;
  if (clock && hidden === null)
    return (
      <div className="pair-card floating" role="alertdialog" aria-labelledby="pair-title">
        <Icon name="clock" size={18} />
        <div>
          <div className="title" id="pair-title">This {pcWord()}’s clock is wrong</div>
          <div className="what">{`It’s ${clockSays(clock)}. Another PC is asking to join, but Pigeon can’t check its request until the time is right.`}</div>
          <div className="buttons">
            <Button onClick={() => setHidden(clock)}>OK</Button>
          </div>
        </div>
      </div>
    );
  if (!r) return null;
  const act = async (fn: () => Promise<{ ok: boolean; err?: string }>) => {
    setBusy(true);
    setError(null);
    const done = await fn().catch(() => ({ ok: false, err: "Something went wrong. Try again." }));
    setBusy(false);
    if (!done.ok) setError(done.err ?? "That didn’t work. Try again.");
  };
  const no = () => void act(() => api.guide.decline(r.pcId));
  return (
    <div className="pair-card floating" role="alertdialog" aria-labelledby="pair-title" aria-describedby="pair-what">
      <Icon name="lock" size={18} />
      <div>
        <div className="title" id="pair-title">{r.code ? `Does ${r.name} show these words?` : `${r.name} wants your passwords and keys`}</div>
        <div className="what" id="pair-what">
          {r.code
            ? `Check its screen before you say yes.${r.person ? "" : " It also gets your servers, skills and Claude’s memory, unless you’ve turned that off."}`
            : r.person
              ? `It says it’s ${r.person}’s, joining this workspace now. Is that right?`
              : "It’s joining this workspace now. Is that you, setting it up?"}
        </div>
      </div>
      {r.code && <Words code={r.code} />}
      {error && <div className="what wrong" role="alert">{error}</div>}
      <div className="buttons">
        {r.code ? (
          <>
            <Button kind="plain" disabled={busy} onClick={no}>
              They’re different
            </Button>
            <Button kind="primary" disabled={busy} onClick={() => void act(() => api.guide.approve(r.pcId, r.code!))}>
              They match
            </Button>
          </>
        ) : r.answered ? (
          <>
            <span className="what" role="status">
              <Spinner size={12} /> {`Waiting for ${r.name}…`}
            </span>
            <Button kind="plain" disabled={busy} onClick={no}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            <Button kind="plain" disabled={busy} onClick={no}>
              Not me
            </Button>
            <Button kind="primary" disabled={busy} onClick={() => void act(() => api.guide.answer(r.pcId))}>
              {r.person ? "Yes, that’s right" : "Yes, it’s me"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
