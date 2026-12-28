// "Which chats are yours?" (Figma S3), the invitation (S6), and the chats on their way (S4).
import { useEffect, useRef, useState } from "react";
import { onGitHub, type FoundWorkspace, type FoundWorkspaces, type GuideDownload } from "../../../shared/guide";
import { Icon } from "../../components/Icon";
import { Button, Spinner } from "../../components/controls";
import { api } from "../../lib/api";
import { SEP, bytes, plural } from "../../lib/format";
import { pcWord } from "../../lib/platform";
import { Foot, GuideActions, Heading, Problem, Row } from "./parts";
import type { StepProps } from "./steps";
import { Terms, type Company } from "./Terms";
import { useAccounts } from "./use";

const all = (a: string[]) => (a.length < 2 ? (a[0] ?? "") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
const few = (pcs: string[]) => (pcs.length > 3 ? `${pcs.slice(0, 2).join(", ")} and ${pcs.length - 2} more` : all(pcs));

/** "On Home PC and Laptop · 9.8 GB", "From Maya · 3 people · 85 chats · 120 MB". */
export function aboutWorkspace(w: FoundWorkspace, invited: boolean): string {
  if (w.no) return w.no;
  const size = w.bytes > 0 ? bytes(w.bytes) : null;
  const chats = w.chats ? plural(w.chats, "chat") : null;
  if (invited || w.invited) return [w.from ? `From ${w.from}` : null, w.people && w.people > 1 ? plural(w.people, "person", "people") : null, chats, size].filter(Boolean).join(SEP) || "Someone invited you to it";
  if (w.from) return [`Shared by ${w.from}`, size, chats].filter(Boolean).join(SEP);
  return [w.pcs.length ? `On ${few(w.pcs)}` : null, size, w.pcs.length ? null : chats].filter(Boolean).join(SEP) || "On your GitHub account";
}

const GB = 1024 ** 3;
/** "3.5 of 9.8 GB · about 8 minutes left". */
export function downloadLine(d: GuideDownload): string {
  if (d.phase === "looking") return "Looking at how much there is…";
  if (d.phase === "unpacking") return "Unpacking them…";
  if (d.phase === "connecting") return "Turning on the sync…";
  if (d.phase === "done") return "They’re here.";
  if (d.phase === "waiting" || d.phase === "failed") return d.error ?? "It stopped for a moment.";
  const total = d.total ? Math.max(d.total, d.done) : null;
  const how = total === null ? bytes(d.done) : total >= GB ? `${(d.done / GB).toFixed(1)} of ${bytes(total)}` : `${bytes(d.done)} of ${bytes(total)}`;
  const min = d.left === null ? null : Math.round(d.left / 60);
  const left = min === null ? null : min < 1 ? "less than a minute left" : min < 90 ? `about ${plural(min, "minute")} left` : `about ${plural(Math.round(min / 60), "hour")} left`;
  return [how, left].filter(Boolean).join(SEP);
}
export const downloadShare = (d: GuideDownload) => (d.phase === "done" || d.phase === "connecting" ? 1 : d.total ? Math.min(1, d.done / d.total) : null);

export function ChatsStep(p: StepProps) {
  const d = p.state.download;
  if (d) return <OnTheirWay {...p} d={d} />;
  if (p.state.connected && p.state.why !== "invited") return <Here {...p} />;
  return <Choose {...p} />;
}

/** The sync is on already: nothing to choose. */
function Here({ next, back, nextLabel }: StepProps) {
  return (
    <>
      <Heading title="Your chats are here">This {pcWord()} is connected, and keeps them up to date.</Heading>
      <GuideActions back={back}>
        <Button kind="primary" onClick={next}>
          {nextLabel}
        </Button>
      </GuideActions>
    </>
  );
}

function OnTheirWay({ d, next, skip, back, nextLabel }: StepProps & { d: GuideDownload }) {
  const share = downloadShare(d);
  const failed = d.phase === "failed";
  const done = d.phase === "done";
  const other = d.workspace !== "main";
  return (
    <>
      <Heading title={failed ? "Your chats didn’t all arrive" : done ? "Your chats are here" : "Bringing your chats here"}>{failed ? "What came so far is kept." : done ? "This only happens once." : "You can carry on while this runs."}</Heading>
      <div className="checklist">
        <div className="check-row">
          <Icon name={failed ? "triangle-alert" : done ? "circle-check" : "cloud-download"} className={failed ? "bad" : done ? "ok" : "plain"} />
          <div className="text">
            <div className="t1">{d.name}</div>
            {!done && !failed && (
              <div className={`bar${share === null ? " unsure" : ""}`} role="progressbar" aria-label={`Bringing ${d.name} here`} aria-valuenow={share === null ? undefined : Math.round(share * 100)} aria-valuemin={0} aria-valuemax={100}>
                <span style={{ width: `${Math.round((share ?? 0) * 100)}%` }} />
              </div>
            )}
            <div className="t2" role={failed ? "alert" : undefined}>{downloadLine(d)}</div>
          </div>
        </div>
      </div>
      <GuideActions back={failed ? undefined : back}>
        {failed ? (
          <>
            <Button kind="primary" onClick={() => void api.guide.retry()}>
              Try again
            </Button>
            <Button kind="plain" onClick={() => void api.guide.leaveDownload()}>
              Choose another
            </Button>
            <Button kind="plain" onClick={skip}>
              Not now
            </Button>
          </>
        ) : (
          <>
            {done && other && <Button onClick={() => void api.guide.openWorkspace(d.workspace)}>{`Open ${d.name}`}</Button>}
            <Button kind="primary" onClick={next}>
              {nextLabel}
            </Button>
          </>
        )}
      </GuideActions>
      <Foot>{failed ? "Trying again goes on from where it stopped." : done ? (other ? `It’s a workspace of its own on this ${pcWord()}, with its own window.` : "New ones arrive by themselves from now on.") : `You can close this window. It carries on, and picks up again if the ${pcWord()} restarts.`}</Foot>
    </>
  );
}

/** A whole address, of a repository kept somewhere else than on GitHub. */
export const elsewhere = (link: string) => /^(https:\/\/[^/]+\/.|git@[^:]+:.|[a-z]:[\\/].|\/.)/i.test(link.trim()) && onGitHub(link) === null;

const HERE: Record<string, Company> = { chatgpt: "OpenAI", claude: "Anthropic", gemini: "Google" };

function Choose({ state, next, skip, back }: StepProps) {
  const invited = state.why === "invited";
  const [found, setFound] = useState<FoundWorkspaces | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [fresh, setFresh] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const accounts = useAccounts();
  const asked = useRef(0);
  const look = (another = false) => {
    const n = ++asked.current;
    setFound(null);
    setError(null);
    const lost = (): FoundWorkspaces => ({ account: null, list: [], complete: false, canChange: false, error: "Something went wrong. Try again." });
    void api.guide.workspaces(another).catch(lost).then((f) => n === asked.current && setFound(f));
  };
  useEffect(() => {
    look();
    return () => void asked.current++;
  }, []);
  const ready = state.accepted || agreed;
  const act = async (key: string, fn: () => Promise<{ ok: boolean; err?: string }>) => {
    if (!ready || busy) return;
    setBusy(key);
    setError(null);
    if (!state.accepted) await api.guide.accept();
    const r = await fn().catch(() => ({ ok: false, err: "Something went wrong. Try again." }));
    setBusy(null);
    if (!r.ok) setError(r.err ?? "That didn’t work. Try again.");
  };
  const list = (found?.list ?? []).filter((w) => !invited || w.invited || w.from);
  const firstUsable = list.find((w) => !w.no)?.key;
  const none = !!found && !found.error && !list.length;
  return (
    <>
      <Heading title={invited ? (none ? "No invitation yet" : found && !found.error ? "You’re invited" : "Your invitation") : none ? "No chats on this account" : "Which chats are yours?"}>
        {!found
          ? "If GitHub asks you to sign in, finish that in your browser."
          : found.error
            ? "GitHub has the list."
            : invited
              ? none
                ? "Nobody has shared a workspace with this GitHub account."
                : `Signed in to GitHub as ${found.account}.`
              : none
                ? "Maybe your other PC uses a different GitHub account."
                : "These are the workspaces on your GitHub account."}
      </Heading>
      <div className="checklist">
        {!found && (
          <div className="check-row with-action" role="status">
            <Spinner size={16} />
            <div className="text">
              <div className="t1">Looking on GitHub…</div>
            </div>
          </div>
        )}
        {found?.error && (
          <div className="check-row with-action">
            <Icon name="triangle-alert" className="bad" />
            <div className="text">
              <div className="t1">The list didn’t load</div>
              <div className="t2" role="alert">{found.error}</div>
            </div>
            <Button onClick={() => look()}>Try again</Button>
          </div>
        )}
        {list.map((w) => (
          <Row key={w.key} icon={invited ? "users" : "messages-square"} title={w.name} detail={aboutWorkspace(w, invited)}>
            {!w.no && (
              <Button kind={w.key === firstUsable ? "primary" : "secondary"} disabled={!ready || !!busy} aria-label={`${invited || w.invited ? "Join" : "Use"} ${w.name}`} aria-describedby={ready ? undefined : "guide-terms"} onClick={() => void act(w.key, () => api.guide.take(w.key))}>
                {busy === w.key && <Spinner size={12} />}
                {invited || w.invited ? "Join" : "Use this"}
              </Button>
            )}
          </Row>
        ))}
        {found && !found.error && !found.complete && (
          <Row icon="info" title="GitHub didn’t show everything" detail="Is one missing? Look again, or paste its link.">
            <Button onClick={() => look()}>Look again</Button>
          </Row>
        )}
        {found && !invited && !fresh && <Row icon="plus" title="Start a new, empty one" detail="Pigeon makes a private repository for you." onClick={() => setFresh(true)} />}
        {fresh && (
          <Row icon="plus" title="Start with no chats?" detail={state.why === "another" ? "Your other PCs keep using their own. They won’t share this one." : "Pigeon makes a private repository on your GitHub account."}>
            <Button kind="plain" disabled={!!busy} onClick={() => setFresh(false)}>
              Cancel
            </Button>
            <Button disabled={!ready || !!busy} aria-describedby={ready ? undefined : "guide-terms"} onClick={() => void act("new", () => api.guide.makeNew())}>
              {busy === "new" && <Spinner size={12} />}
              Make it
            </Button>
          </Row>
        )}
        {link !== null && (
          <div className="repo-address">
            <input type="text" aria-label="The workspace’s link" placeholder="https://github.com/you/repo" value={link} autoFocus spellCheck={false} disabled={!!busy} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === "Enter" && link.trim() && void act("link", () => api.guide.takeAddress(link))} />
            <Button disabled={!ready || !!busy || !link.trim()} aria-describedby={ready ? undefined : "guide-terms"} onClick={() => void act("link", () => api.guide.takeAddress(link))}>
              {busy === "link" && <Spinner size={12} />}
              Use it
            </Button>
          </div>
        )}
        {link !== null && elsewhere(link) && <Row icon="info" title="This one isn’t on GitHub" detail="Pigeon can’t check that it’s private. Make sure only you can open it." />}
      </div>
      {!state.accepted && (
        <div id="guide-terms">
          <Terms here={(accounts ?? []).filter((a) => a.installed).map((a) => HERE[a.id])} accepted={agreed} onChange={setAgreed} />
        </div>
      )}
      <Problem text={error} />
      <GuideActions back={back}>
        {link === null && (
          <Button kind="plain" onClick={() => setLink("")}>
            {invited ? "I have a link" : "Paste a link instead"}
          </Button>
        )}
        <Button kind="plain" onClick={skip}>
          Skip for now
        </Button>
      </GuideActions>
      <Foot>
        {invited ? "Everyone in a workspace can read its chats, except private ones." : "Only repositories made by Pigeon are shown."}
        {found && (found.account || found.canChange) && (
          <div className="who">
            {found.account && !invited ? `Signed in to GitHub as ${found.account}.` : ""}{" "}
            {found.canChange && (
              <button type="button" className="text-link" disabled={!!busy} onClick={() => look(true)}>
                Use another account
              </button>
            )}
          </div>
        )}
      </Foot>
    </>
  );
}
