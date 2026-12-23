// The Microsoft Store version's first screens, in the welcome's own window (Figma: Store first
// run). The main process goes from one to the next (main/first-run); this only shows where it is.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { SetupState, SetupTool } from "../../shared/types";
import { AppMark } from "../components/AppMark";
import { Icon } from "../components/Icon";
import { Button, IconButton, Spinner } from "../components/controls";
import { api } from "../lib/api";

/** Where the set-up is; undefined until it's known, null in every other version. */
export function useSetup(): SetupState | null | undefined {
  const [s, setS] = useState<SetupState | null | undefined>(undefined);
  useEffect(() => {
    const off = api.on("setup", setS);
    void api.setup.state().then((now) => setS((was) => was ?? now));
    return off;
  }, []);
  return s;
}

/** The window is as tall as what it shows. */
export function useFittedWindow(dep: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) api.window.setWelcomeHeight(ref.current.offsetHeight);
  }, [dep]);
  return ref;
}

const TOOL: Record<SetupTool["id"], { name: string; what: string }> = {
  git: { name: "Git", what: "Keeps your chats in sync" },
  node: { name: "Node.js", what: "Backs up the chats you have in a terminal" },
  claude: { name: "Claude Code", what: "Lets you chat with Claude on the plan you already have" },
  parts: { name: "Pigeon’s own parts", what: "Its updates, and Anthropic’s kit for Claude chats" },
};
const MAKER: Record<SetupTool["id"], string> = { git: "Git for Windows", node: "Node.js", claude: "Anthropic", parts: "" };
const list = (a: string[]) => (a.length < 2 ? (a[0] ?? "") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);

function Row({ icon, title, detail, children }: { icon: ReactNode; title: string; detail: ReactNode; children?: ReactNode }) {
  return (
    <div className={`check-row${children ? " with-action" : ""}`}>
      {icon}
      <div className="text">
        <div className="t1">{title}</div>
        <div className="t2">{detail}</div>
      </div>
      {children}
    </div>
  );
}

function ToolRow({ t, next }: { t: SetupTool; next: boolean }) {
  const icon =
    t.state === "installing" ? (
      <Spinner size={16} />
    ) : (
      <Icon name={t.state === "failed" ? "triangle-alert" : t.state === "here" || t.state === "installed" ? "circle-check" : "circle-dashed"} className={t.state === "failed" ? "bad" : t.state === "here" || t.state === "installed" ? "ok" : "wait"} />
    );
  const detail = {
    here: "Already on this PC",
    missing: TOOL[t.id].what,
    waiting: next ? "Next" : "Waiting",
    installing: t.id === "parts" || t.id === "claude" ? "Installing…" : "Installing… Windows may ask for your permission",
    installed: "Installed",
    failed: t.why ?? "It didn't install",
  }[t.state];
  return (
    <Row icon={icon} title={TOOL[t.id].name} detail={detail}>
      {t.state === "failed" && <Button onClick={() => void api.setup.install(t.id)}>Try again</Button>}
    </Row>
  );
}

export function FirstRun({ s }: { s: SetupState }) {
  const [adding, setAdding] = useState(false);
  const [remote, setRemote] = useState("");
  const title = useRef<HTMLHeadingElement>(null);
  const win = useFittedWindow(`${JSON.stringify(s)}${adding}`);
  // A new screen is read out from its title.
  useEffect(() => title.current?.focus(), [s.screen]);

  const missing = s.tools.filter((t) => t.state === "missing" && t.id !== "parts");
  const failed = s.tools.filter((t) => t.state === "failed");
  const busy = s.busy !== null;
  let body: ReactNode;
  if (s.screen === "other") {
    body = (
      <>
        <h1 ref={title} tabIndex={-1}>Pigeon is already on this PC</h1>
        <p className="lede">You have the one from our website. Both would work on the same chats, so use one.</p>
        <div className="checklist">
          <Row icon={<Icon name="circle-check" className="plain" />} title="Your things come with you" detail="Chats, settings and workspaces" />
          <Row icon={<Icon name="settings" className="plain" />} title="Then you remove the old one" detail="Pigeon opens the right page in Windows’ settings" />
        </div>
        <Problem text={s.error} />
        <div className="row-actions">
          <Button kind="primary" className="btn-lg" disabled={busy} onClick={() => void api.setup.move()}>
            {s.busy === "move" && <Spinner size={14} />}
            {s.busy === "move" ? `Copying… ${s.progress ?? 0}%` : "Move to this version"}
          </Button>
          <Button kind="plain" className="btn-lg" disabled={busy} onClick={() => void api.setup.keepOther()}>
            Keep the other one
          </Button>
        </div>
        <div className="foot">Pigeon doesn’t delete anything itself.</div>
      </>
    );
  } else if (s.screen === "tools") {
    body = (
      <>
        <h1 ref={title} tabIndex={-1}>Set up Pigeon</h1>
        <p className="lede">Pigeon works with a few free tools. It can install the ones this PC doesn’t have.</p>
        <div className="checklist">
          {s.tools.map((t) => (
            <ToolRow key={t.id} t={t} next={false} />
          ))}
        </div>
        <div className="row-actions">
          <Button kind="primary" className="btn-lg" onClick={() => void api.setup.install()}>
            {missing.length === 0 ? "Continue" : missing.length === 1 ? `Install ${TOOL[missing[0].id].name}` : `Install ${missing.length} tools`}
          </Button>
          <Button kind="plain" className="btn-lg" onClick={() => void api.setup.next()}>
            I’ll do it myself
          </Button>
        </div>
        <div className="foot">
          {missing.length ? `${missing.length === 1 ? "It comes" : "They come"} from ${list(missing.map((t) => MAKER[t.id]))}. ` : ""}Windows may ask for your permission.
        </div>
      </>
    );
  } else if (s.screen === "installing") {
    const working = s.tools.some((t) => t.state === "installing" || t.state === "waiting");
    const first = s.tools.find((t) => t.state === "waiting");
    body = (
      <>
        <h1 ref={title} tabIndex={-1}>{working ? "Setting things up" : "Everything is ready"}</h1>
        <p className="lede">{working ? "This can take a few minutes. You can carry on with something else meanwhile." : "Pigeon has what it needs."}</p>
        <div className="checklist" role="status">
          {s.tools.map((t) => (
            <ToolRow key={t.id} t={t} next={t === first} />
          ))}
        </div>
        <div className="row-actions">
          <Button kind="primary" className="btn-lg" disabled={working} onClick={() => void api.setup.next()}>
            Continue
          </Button>
          {working && (
            <Button kind="plain" className="btn-lg" disabled={s.busy === "stopping"} onClick={() => void api.setup.cancel()}>
              {s.busy === "stopping" ? "Stopping after this one…" : "Cancel"}
            </Button>
          )}
        </div>
        {working && <div className="foot">Anything already installed stays if you cancel.</div>}
      </>
    );
  } else if (s.screen === "failed") {
    const ids = failed.map((t) => t.id);
    const why = ids.includes("git") ? "Chats don’t sync, and Pigeon can’t update, until Git is here." : ids.includes("claude") || ids.includes("parts") ? "You can read your chats. Chatting with Claude waits until this is here." : "Chats in Pigeon still sync. Ones in a terminal won’t until Node.js is here.";
    body = (
      <>
        <h1 ref={title} tabIndex={-1}>{failed.length === 1 ? (ids[0] === "parts" ? "One part didn’t install" : "One tool didn’t install") : `${failed.length} things didn’t install`}</h1>
        <p className="lede">{failed.length === s.tools.length ? "Nothing on this PC has changed." : "Everything else is ready."}</p>
        <div className="checklist">
          {s.tools.map((t) => (
            <ToolRow key={t.id} t={t} next={false} />
          ))}
        </div>
        <div className="row-actions">
          <Button kind="primary" className="btn-lg" onClick={() => void api.setup.next()}>
            {failed.length === 1 ? "Continue without it" : "Continue without them"}
          </Button>
          {failed.length === 1 && WHERE[failed[0].id] && (
            <Button kind="plain" className="btn-lg" onClick={() => void api.app.openExternal(WHERE[failed[0].id]!)}>
              Install it myself
            </Button>
          )}
        </div>
        <div className="foot">{why}</div>
      </>
    );
  } else {
    const connect = () => remote.trim() && void api.setup.connect(remote);
    body = (
      <>
        <h1 ref={title} tabIndex={-1}>Keep your chats in sync?</h1>
        <p className="lede">Pigeon backs them up to a private GitHub repository of your own, so your other PCs have them too.</p>
        <div className="checklist">
          <Row icon={<Icon name="github" className="plain" />} title="Make a new one" detail={s.busy === "make" ? "Finish signing in to GitHub in your browser" : "Signs in to GitHub and makes a private repository"}>
            <Button disabled={busy} onClick={() => void api.setup.makeRepo()}>
              {s.busy === "make" && <Spinner size={12} />}
              {s.busy === "make" ? "Making it…" : "Make one"}
            </Button>
          </Row>
          <Row icon={<Icon name="folder-git-2" className="plain" />} title="Use one I have" detail="The one your other PCs already use">
            {!adding && (
              <Button disabled={busy} onClick={() => setAdding(true)}>
                Connect
              </Button>
            )}
          </Row>
          {adding && (
            <div className="repo-address">
              <input type="text" aria-label="Repository address" placeholder="https://github.com/you/repo" value={remote} autoFocus spellCheck={false} disabled={busy} onChange={(e) => setRemote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && connect()} />
              <Button disabled={busy || !remote.trim()} onClick={connect}>
                Connect
              </Button>
            </div>
          )}
        </div>
        <Problem text={s.error} />
        <div className="row-actions">
          <Button kind="plain" className="btn-lg" disabled={busy} onClick={() => (s.later ? window.close() : void api.setup.skipSync())}>
            Not now
          </Button>
        </div>
        <div className="foot" role="status">
          {s.busy === "restart" ? (
            <>
              <Spinner size={12} /> Sync is set up. Pigeon restarts when your chats have finished.
            </>
          ) : s.busy === "connect" ? (
            <>
              <Spinner size={12} /> Connecting. With years of chats this can take a while.
            </>
          ) : (
            "Without it, your chats stay on this PC. You can turn it on later in Settings."
          )}
        </div>
      </>
    );
  }
  return (
    <div className="welcome-window first-run">
      <div className="welcome-drag drag" />
      <div ref={win} className="fitted">
        <IconButton icon="x" label={s.later ? "Close" : "Close Pigeon"} className="close" onClick={() => window.close()} />
        <div className="welcome-icon">
          <AppMark size={72} />
        </div>
        {body}
      </div>
    </div>
  );
}

/** Where to get each one yourself. */
const WHERE: Partial<Record<SetupTool["id"], string>> = {
  git: "https://git-scm.com/downloads/win",
  node: "https://nodejs.org/en/download",
  claude: "https://code.claude.com/docs/en/setup",
};

const Problem = ({ text }: { text: string | null }) => (text ? <p className="ws-error" role="alert">{text}</p> : null);
