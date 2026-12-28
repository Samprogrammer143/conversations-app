// "Your accounts" (Figma S2), and the same rows in Settings > Connections: ChatGPT, Claude and
// Gemini side by side in the app's own order. A check without an answer says so, never "signed in".
import { useState, type ReactNode } from "react";
import type { GuideAccount } from "../../../shared/guide";
import { Icon } from "../../components/Icon";
import { Button, Spinner } from "../../components/controls";
import { api } from "../../lib/api";
import { computerWord } from "../../lib/platform";
import { Foot, GuideActions, Heading } from "./parts";
import type { StepProps } from "./steps";
import { COMPANY, useAccounts } from "./use";

/** What a row says under the company's name. */
export function accountLine(a: GuideAccount): string {
  const c = COMPANY[a.id];
  if (a.busy === "installing") return `Installing ${c.needs}…`;
  if (a.busy === "browser") return "Waiting for you to finish in the browser…";
  if (a.busy === "terminal") return `Waiting for you to finish in ${c.program}’s window…`;
  if (a.error) return a.error;
  if (!a.checked) return "Checking…";
  if (a.state === "in") return a.email ? `Signed in as ${a.email}` : "Signed in";
  if (a.state === "unknown") return "It couldn’t be checked whether you’re signed in.";
  return a.installed ? "Not signed in" : `Needs ${c.needs}. Pigeon installs it for you.`;
}

const IN_SETUP = { row: "check-row with-action account", logo: "logo", text: "text", t1: "t1", t2: "t2" };
const IN_SETTINGS = { row: "s-row account", logo: "s-logo", text: "s-text", t1: "s-label", t2: "s-detail" };

/** One company. `signedIn`: what stands at the end once you are (Settings has Sign out there). */
export function AccountRow({ a, signedIn, inSettings = false }: { a: GuideAccount; signedIn?: ReactNode; inSettings?: boolean }) {
  const k = inSettings ? IN_SETTINGS : IN_SETUP;
  const [code, setCode] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const c = COMPANY[a.id];
  const waiting = a.busy === "browser" || a.busy === "terminal";
  const sendCode = async () => {
    if (!code?.trim()) return;
    setCodeError(null);
    const r = await api.guide.signInCode(code.trim());
    if (r.ok) {
      setCode(null);
      void api.guide.accounts(true);
    } else setCodeError(r.err ?? "That code didn’t work. Try again.");
  };
  return (
    <div className={k.row} data-company={a.id}>
      {inSettings ? <span className="app-tile"><Icon name={c.logo} size={14} className={c.logo} /></span> : <Icon name={c.logo} size={20} className={`${k.logo} ${c.logo}`} />}
      <div className={k.text}>
        <div className={k.t1}>{c.name}</div>
        <div className={`${k.t2}${a.state === "in" && !a.busy ? " in" : ""}${a.error && !a.busy ? " wrong" : ""}`} role="status">
          {accountLine(a)}
        </div>
        {a.busy === "browser" && a.page && (
          <div className="links">
            <button type="button" className="text-link" onClick={() => void api.guide.openPage(a.id)}>
              Browser didn’t open? Open the page
            </button>
            <button type="button" className="text-link" onClick={() => void api.guide.copyPage(a.id).then((ok) => ok && (setCopied(true), setTimeout(() => setCopied(false), 2000)))}>
              {copied ? "Copied" : "Copy link"}
            </button>
            {a.id === "claude" && code === null && (
              <button type="button" className="text-link" onClick={() => setCode("")}>
                I have a code
              </button>
            )}
          </div>
        )}
        {a.busy === "browser" && code !== null && (
          <div className="paste">
            <input type="text" aria-label="The code from Claude’s page" placeholder="Paste the code" value={code} autoFocus spellCheck={false} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void sendCode()} />
            <Button disabled={!code.trim()} onClick={() => void sendCode()}>
              Use it
            </Button>
          </div>
        )}
        {a.busy === "browser" && codeError && <div className={`${k.t2} wrong`} role="alert">{codeError}</div>}
      </div>
      {a.busy === "installing" ? (
        <Spinner size={16} />
      ) : waiting ? (
        <Button kind="plain" onClick={() => void api.guide.cancelSignIn(a.id)}>
          Cancel
        </Button>
      ) : a.state === "in" ? (
        (signedIn ?? <Icon name="check" label="Signed in" />)
      ) : a.state === "unknown" ? (
        !a.checked ? <Spinner size={16} /> : <Button onClick={() => void api.guide.accounts(true)}>Check again</Button>
      ) : (
        <Button aria-label={`Sign in to ${c.name}`} onClick={() => void api.guide.signIn(a.id)}>
          Sign in
        </Button>
      )}
    </div>
  );
}

/** The way back into the setup (S9). */
export function RunSetupAgain() {
  return (
    <button type="button" className="s-row s-link run-setup" onClick={() => void api.guide.open()}>
      <div className="s-text">
        <div className="s-label">Run setup again…</div>
        <div className="s-detail">Goes through the steps you skipped.</div>
      </div>
      <Icon name="chevron-right" size={14} />
    </button>
  );
}

export function AccountsStep({ state, next, skip, back }: StepProps) {
  const list = useAccounts();
  return (
    <>
      <Heading title="Your accounts">Sign in to the ones you have. One is enough.</Heading>
      <div className="checklist">
        {(list ?? []).map((a) => (
          <AccountRow key={a.id} a={a} />
        ))}
      </div>
      <GuideActions back={back}>
        <Button kind="primary" onClick={state.signedIn.length ? next : skip}>
          Continue
        </Button>
      </GuideActions>
      <Foot>Each {computerWord()} signs in for itself. Your sign-ins are never uploaded.</Foot>
    </>
  );
}
