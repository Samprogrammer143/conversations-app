// A new PC asks to join (Figma C1 to C5): is it you, do the four words match on both screens, and
// your fingerprint before "They match" goes out. The PC you're connected to does the letting in.
import { useEffect, useState } from "react";
import { Icon } from "../../renderer/components/Icon";
import { asking } from "../../renderer/features/setup/PairingCard";
import { api } from "../../renderer/lib/api";
import { useStore } from "../../renderer/lib/store";
import { native } from "../native";
import { Big, Cell, Group, pcIcon, Sheet, Working } from "./kit";
import { useLive } from "./live";
import { useNav } from "./nav";
import { useHere } from "./Chat";

/** In the list of PCs: one that's joining now. */
export function AddPcNote() {
  const r = asking(useLive((s) => s.pairing));
  if (!r) return null;
  return (
    <Group label="Joining">
      <Cell icon={pcIcon(r.name)} title={r.name} sub="Wants to join this workspace" end="go" onClick={() => useNav.setState({ joinHidden: null })} />
    </Group>
  );
}

export function JoiningSheet() {
  const p = useLive((s) => s.pairing);
  const hidden = useNav((s) => s.joinHidden);
  const here = useHere();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [after, setAfter] = useState<{ in: boolean; name: string } | null>(null);
  const r = asking(p);
  useEffect(() => setError(null), [r?.pcId, r?.code, r?.answered]);
  if (after)
    return (
      <Sheet
        key="after"
        title={after.in ? `${after.name} is in` : `${after.name} was kept out`}
        sub={after.in ? "Your chats, passwords and keys are on their way to it." : "It got no passwords or keys. If it wasn’t you, someone may have your GitHub password: change it."}
        onClose={() => setAfter(null)}
        foot={
          after.in ? (
            <Big kind="accent" onClick={() => setAfter(null)}>
              Done
            </Big>
          ) : (
            <>
              <Big onClick={() => setAfter(null)}>Close</Big>
              <Big kind="accent" onClick={() => (window.open("https://github.com/settings/security", "_blank"), setAfter(null))}>
                Open GitHub
              </Big>
            </>
          )
        }
      />
    );
  if (!r || hidden === r.pcId) return null;
  const later = () => useNav.setState({ joinHidden: r.pcId });
  const act = async (fn: () => Promise<{ ok: boolean; err?: string }>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    const done = await fn().catch(() => ({ ok: false, err: "That didn’t reach your PC. Try again." }));
    setBusy(false);
    if (!done.ok) setError(done.err ?? "That didn’t work. Try again.");
    return done.ok;
  };
  const no = () => void act(() => api.guide.decline(r.pcId)).then((ok) => ok && setAfter({ in: false, name: r.name }));
  const yes = async () => {
    // (The words are compared by you; the fingerprint says it is you who did.)
    if (native) {
      const c = await native.confirm({ title: `Let ${r.name} in`, sub: "It gets your chats, passwords and keys." }).catch(() => ({ ok: false, none: false }));
      if (c.none) return useStore.getState().toast({ text: "Set a screen lock on your phone first, or say yes on a PC", icon: "alert" });
      if (!c.ok) return;
    }
    if (await act(() => api.guide.approve(r.pcId, r.code!))) setAfter({ in: true, name: r.name });
  };
  const wrong = error && (
    <p className="ph-wrong" role="alert">
      {error}
    </p>
  );
  if (r.code)
    return (
      <Sheet
        key="words"
        icon={<Icon name="shield-check" size={18} />}
        title="Do the words match?"
        sub={`Check the screen of ${r.name}.`}
        onClose={later}
        foot={
          <>
            <Big disabled={busy} onClick={no}>
              They’re different
            </Big>
            <Big kind="accent" disabled={busy} onClick={() => void yes()}>
              They match
            </Big>
          </>
        }
      >
        <div className="ph-words" aria-label={`The words: ${r.code}`}>
          {r.code.split(" ").map((w, i) => (
            <span key={i}>{w}</span>
          ))}
        </div>
        {wrong}
      </Sheet>
    );
  if (r.answered)
    return (
      <Sheet key="wait" title={`Waiting for ${r.name}…`} sub="Four words come up on both screens in a moment." onClose={later} foot={<Big disabled={busy} onClick={no}>Cancel</Big>}>
        <div className="ph-wait">
          <Working size={28} />
        </div>
        {wrong}
      </Sheet>
    );
  return (
    <Sheet
      key="you"
      icon={<Icon name={pcIcon(r.name)} size={18} />}
      title="Is this you?"
      sub={r.person ? `${r.name} says it’s ${r.person}’s, and is joining this workspace. It’s asking for the passwords and keys.` : `${r.name} is joining this workspace. It’s asking for your passwords and keys.`}
      onClose={later}
      foot={
        <>
          <Big disabled={busy} onClick={no}>
            Not me
          </Big>
          <Big kind="accent" disabled={busy || !here} onClick={() => void act(() => api.guide.answer(r.pcId))}>
            {r.person ? "Yes, that’s right" : "Yes, it’s me"}
          </Big>
        </>
      }
    >
      {wrong}
    </Sheet>
  );
}
