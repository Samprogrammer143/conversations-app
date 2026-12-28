// Two sheets of the phone's own that have steps: adding another GitHub account (Figma M11a to d),
// and one PC's (keep awake, sleep, shut down; M12a, M12b).
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../renderer/components/Icon";
import { Sheet } from "./app/kit";
import { CodeToCopy } from "./code";
import { ORG_ACCESS_URL, connection, allTokens, findAllWorkspaces, findWorkspaces, savedWorkspaces, startDeviceFlow, userOrgs, waitForToken, whoAmI, type DeviceCode } from "./github";
import { copyText } from "./state";

type AddPhase = "code" | "looking" | "same" | "none" | "error";

/**
 * M11a–d: adding another GitHub account (a workspace under another one, like YCS). The code to
 * paste on GitHub (hold to copy; copied as GitHub opens), then who signed in and what was found:
 * workspaces (back to the switcher, which lists them), the same account again, or nothing (most
 * likely an organisation that hasn't allowed the app yet: its page on GitHub, and "look again").
 */
export function AddAccountSheet({ onClose, onAdded }: { onClose: () => void; onAdded: (note: string) => void }) {
  const [code, setCode] = useState<DeviceCode | null>(null);
  const [phase, setPhase] = useState<AddPhase>("code");
  const [login, setLogin] = useState("");
  const [orgs, setOrgs] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const [round, setRound] = useState(0);
  const token = useRef<string | null>(null);
  // "Waiting for the connection…" while GitHub can't be reached yet.
  const [waiting, setWaitingState] = useState(connection.waiting);
  useEffect(() => {
    connection.listeners.add(setWaitingState);
    return () => void connection.listeners.delete(setWaitingState);
  }, []);
  // A failed try is tried again by itself when the network comes back.
  useEffect(() => {
    if (phase !== "error") return;
    const again = () => setRound((r) => r + 1);
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [phase]);

  // Held in a ref: the switcher behind redraws (a reconnect, a PC coming on) with a new onAdded,
  // and the sign-in below must not start over for that (it would throw away the code just approved).
  const added = useRef(onAdded);
  added.current = onAdded;
  const look = useCallback(async (t: string, who: string) => {
    setPhase("looking");
    const mine = await findWorkspaces(t).catch(() => []);
    if (mine.length) {
      await findAllWorkspaces().catch(() => []);
      added.current(`Added ${mine.map((w) => w.name).join(", ")} from ${who}.`);
      return;
    }
    setOrgs(await userOrgs(t).catch(() => []));
    setPhase("none");
  }, []);

  useEffect(() => {
    let cancelled = false;
    setPhase("code");
    setCode(null);
    setErr("");
    (async () => {
      try {
        const known = await Promise.all(allTokens().map((t) => whoAmI(t).catch(() => "")));
        const c = await startDeviceFlow();
        if (cancelled) return;
        setCode(c);
        const t = await waitForToken(c, () => cancelled);
        const who = await whoAmI(t).catch(() => "");
        if (cancelled) return;
        setLogin(who);
        token.current = t;
        // An account signed in before (an earlier try, or the first one): looked through all the same,
        // and only "already here" when it has nothing that isn't listed yet.
        if (who && known.includes(who)) {
          const listed = new Set(savedWorkspaces().map((w) => w.room));
          const mine = await findWorkspaces(t).catch(() => []);
          if (cancelled) return;
          if (mine.length && mine.every((w) => listed.has(w.room))) {
            setPhase("same");
            return;
          }
        }
        await look(t, who);
      } catch (e) {
        if (!cancelled && (e as Error).message !== "cancelled") {
          setErr((e as Error).message);
          setPhase("error");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [round, look]);

  const signedIn = phase !== "code" && phase !== "error";
  const steps = (
    <>
      <div className="add-step">
        <span className={`num${signedIn ? " done" : ""}`}>{signedIn ? <Icon name="check" size={16} /> : "1"}</span>
        <span>{signedIn ? `Signed in as ${login || "the other account"}` : "Open GitHub and sign in as the other account"}</span>
      </div>
      {phase === "code" && (
        <div className="add-step">
          <span className="num">2</span>
          <span>Paste this code</span>
        </div>
      )}
    </>
  );

  return (
    <Sheet title="Add a GitHub account" sub={phase === "code" || phase === "looking" ? "For a workspace under another account, like YCS." : undefined} onClose={onClose}>
      {phase !== "error" && steps}
      {phase === "code" && (
        <>
          <div className="add-code">{code ? <CodeToCopy code={code.user_code} /> : <span className="device-code waiting">····-····</span>}</div>
          {waiting && !code && (
            <div className="add-status">
              <Icon name="loader-circle" size={18} className="spin" />
              <span>Waiting for the connection…</span>
            </div>
          )}
          <div className="sheet-actions">
            <button
              className="big-button"
              disabled={!code}
              onClick={async () => {
                await copyText(code!.user_code);
                window.open(code!.verification_uri, "_blank");
              }}
            >
              Open GitHub
            </button>
            <button className="text-button" onClick={onClose}>
              Cancel
            </button>
          </div>
        </>
      )}
      {phase === "looking" && (
        <>
          <div className="add-status">
            <Icon name="loader-circle" size={18} className="spin" />
            <span>{waiting ? "Waiting for the connection…" : "Looking for its workspaces…"}</span>
          </div>
          <div className="sheet-actions">
            <button className="big-button quiet" onClick={onClose}>
              Cancel
            </button>
          </div>
        </>
      )}
      {phase === "same" && (
        <>
          <div className="add-card">
            <div className="title">
              <Icon name="triangle-alert" size={18} />
              <span>{login}'s workspaces are already here</span>
            </div>
            <p>To add a different account, sign out of GitHub in your browser first, then try again.</p>
          </div>
          <div className="sheet-actions">
            <button className="big-button" onClick={() => setRound((r) => r + 1)}>
              Try again
            </button>
            <button className="text-button" onClick={onClose}>
              Cancel
            </button>
          </div>
        </>
      )}
      {phase === "none" && (
        <>
          <div className="add-card">
            <div className="title">
              <Icon name="triangle-alert" size={18} />
              <span>{orgs.length ? `${orgs.join(", ")} ${orgs.length === 1 ? "hasn't" : "haven't"} allowed Conversations yet` : `Nothing found on ${login || "that account"} yet`}</span>
            </div>
            <p>
              {orgs.length
                ? "GitHub hides an organisation's repositories from an app until the organisation allows it. Its owner can do it in a minute on GitHub."
                : "If the workspace belongs to an organisation (YCS is under yacht-cloud), GitHub hides it, and the organisation itself, until the organisation allows Conversations. On GitHub, press Grant (or Request) next to the organisation."}
            </p>
          </div>
          <div className="sheet-actions">
            <button className="big-button" onClick={() => window.open(ORG_ACCESS_URL, "_blank")}>
              Allow it on GitHub
            </button>
            <button className="text-button" onClick={() => token.current && void look(token.current, login)}>
              I've allowed it: look again
            </button>
          </div>
        </>
      )}
      {phase === "error" && (
        <>
          <div className="add-card">
            <div className="title">
              <Icon name="triangle-alert" size={18} />
              <span>That didn't work</span>
            </div>
            <p>{err}</p>
          </div>
          <div className="sheet-actions">
            <button className="big-button" onClick={() => setRound((r) => r + 1)}>
              Try again
            </button>
            <button className="text-button" onClick={onClose}>
              Cancel
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}

/** What a PC tells the phone about itself (settings, M12a). */
export interface PcStatus {
  keepAwake: boolean;
  onBattery: boolean;
  /** Titles of the chats Claude is working in there now. */
  running?: string[];
}

/** M12a: one PC's sheet (keep awake, Sleep, Shut down); M12b: confirming Shut down (and Sleep while Claude works). */
export function PcSheet({ name, status, onClose, onKeepAwake, onPower }: { name: string; status: PcStatus; onClose: () => void; onKeepAwake: (v: boolean) => void; onPower: (a: "sleep" | "shutdown") => Promise<unknown> }) {
  const [confirm, setConfirm] = useState<"sleep" | "shutdown" | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const running = status.running ?? [];
  const icon = /laptop|macbook/i.test(name) ? "laptop" : "monitor";
  const go = async (action: "sleep" | "shutdown") => {
    setErr(null);
    try {
      await onPower(action);
      setDone(action === "sleep" ? `${name} is going to sleep.` : `${name} is shutting down.`);
      setTimeout(onClose, 1800);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  if (done)
    return (
      <Sheet title={done} onClose={onClose}>
        <p className="sheet-done">{"You can't switch it back on from your phone."}</p>
      </Sheet>
    );
  if (confirm) {
    const sleep = confirm === "sleep";
    return (
      <Sheet title={sleep ? `Put ${name} to sleep?` : `Shut down ${name}?`} onClose={() => setConfirm(null)}>
        {running.length > 0 && (
          <div className="add-card">
            <div className="title">
              <Icon name="triangle-alert" size={18} />
              <span>
                Claude is still working in {running.length} {running.length === 1 ? "chat" : "chats"}
              </span>
            </div>
            <p>
              {running.length === 1 ? `“${running[0]}”` : running.map((t) => `“${t}”`).join(", ")} {sleep ? "pauses where it is, and carries on when the PC wakes." : "stops where it is. You can carry it on once the PC is back on."}
            </p>
          </div>
        )}
        <p className="sheet-done">{sleep ? "You can't wake it from your phone." : "You can't switch it back on from your phone."}</p>
        {err && <p className="sheet-error">{err}</p>}
        <div className="sheet-actions">
          <button className="big-button danger" onClick={() => void go(confirm)}>
            {sleep ? "Sleep" : "Shut down"}
          </button>
          <button className="text-button" onClick={() => setConfirm(null)}>
            Cancel
          </button>
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet title={name} onClose={onClose}>
      <div className="pc-sheet-status">
        <span className="dot on" />
        {running.length ? `On · Claude is working in ${running.length} ${running.length === 1 ? "chat" : "chats"}` : "On"}
      </div>
      <div className="sheet-list">
        <div className="sheet-row">
          <Icon name={icon} size={22} />
          <span className="text">
            <span className="name">Keep awake for my phone</span>
            <span className="row-sub">Only while plugged in</span>
          </span>
          <Toggle label="Keep awake for my phone" on={status.keepAwake} onChange={onKeepAwake} />
        </div>
        <button className="sheet-row" onClick={() => (running.length ? setConfirm("sleep") : void go("sleep"))}>
          <Icon name="moon" size={22} />
          <span className="text">
            <span className="name">Sleep</span>
            <span className="row-sub">Wakes at the PC in seconds, everything as it was</span>
          </span>
        </button>
        <button className="sheet-row danger" onClick={() => setConfirm("shutdown")}>
          <Icon name="power" size={22} />
          <span className="text">
            <span className="name">Shut down</span>
            <span className="row-sub">Closes everything. Switch it back on at the PC.</span>
          </span>
        </button>
      </div>
      {err && <p className="sheet-error">{err}</p>}
    </Sheet>
  );
}

function Toggle({ on, disabled, onChange, label }: { on: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`phone-toggle${on ? " on" : ""}`} onClick={() => onChange(!on)} />;
}
