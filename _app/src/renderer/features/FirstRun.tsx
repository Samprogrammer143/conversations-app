// The Microsoft Store version's first screens, in the welcome's own window (Figma: Store first
// run). The main process goes from one to the next (main/first-run); this only shows where it is.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { importLabels, isOtherSource, type OtherSource } from "../../shared/chat-import";
import type { ChatToolId, EarlierProject, SetupState, SetupTool } from "../../shared/types";
import { AppMark } from "../components/AppMark";
import { Icon } from "../components/Icon";
import { Button, IconButton, Spinner, Toggle } from "../components/controls";
import { api } from "../lib/api";
import { SEP, plural } from "../lib/format";
import { pcWord } from "../lib/platform";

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
    const el = ref.current;
    if (!el) return;
    const fit = () => api.window.setWelcomeHeight(el.offsetHeight);
    fit();
    // (Rows that arrive a moment later, too.)
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, [dep]);
  return ref;
}

const TOOL: Record<SetupTool["id"], { name: string; what: string }> = {
  git: { name: "Git", what: "Keeps your chats in sync" },
  node: { name: "Node.js", what: "Backs up the chats you have in a terminal" },
  claude: { name: "Claude Code", what: "What Claude runs on" },
  codex: { name: "Codex", what: "What ChatGPT runs on" },
  agy: { name: "Antigravity", what: "What Gemini runs on" },
  parts: { name: "Pigeon’s own parts", what: "Its updates, and Anthropic’s kit for Claude chats" },
};
const MAKER: Record<SetupTool["id"], string> = { git: "Git for Windows", node: "Node.js", claude: "Anthropic", codex: "OpenAI", agy: "Google", parts: "" };
/** Whose models each one is for. */
const CHAT: Record<ChatToolId, { name: string; logo: string }> = {
  claude: { name: "Claude", logo: "claude" },
  codex: { name: "ChatGPT", logo: "openai" },
  agy: { name: "Gemini", logo: "gemini" },
};
const isChat = (id: SetupTool["id"]): id is ChatToolId => id in CHAT;
export const list = (a: string[]) => (a.length < 2 ? (a[0] ?? "") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);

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
    installing: t.id === "git" || t.id === "node" ? "Installing… Windows may ask for your permission" : "Installing…",
    installed: "Installed",
    failed: t.why ?? "It didn't install",
  }[t.state];
  return (
    <Row icon={icon} title={TOOL[t.id].name} detail={detail}>
      {t.state === "failed" && <Button onClick={() => void api.setup.install(t.id)}>Try again</Button>}
    </Row>
  );
}

const earlierCount = (p: EarlierProject) => p.claude + p.codex + Object.values(p.others ?? {}).reduce((n, k) => n + k, 0);
const counts = (p: EarlierProject) => [
  p.claude && plural(p.claude, "Claude chat"),
  p.codex && plural(p.codex, "Codex chat"),
  ...Object.entries(p.others ?? {}).map(([id, n]) => plural(n, importLabels[id as OtherSource] + " chat")),
].filter(Boolean).join(SEP);

/** Which of the chats already on this PC come in (Figma "First run & projects", A2). */
function EarlierChats({ s, title }: { s: SetupState; title: React.RefObject<HTMLHeadingElement | null> }) {
  const [off, setOff] = useState<Set<string>>(new Set());
  const [enabledTools, setEnabledTools] = useState<OtherSource[]>([]);
  const all = s.earlier;
  if (!all && s.error)
    return (
      <>
        <h1 ref={title} tabIndex={-1}>Looking for earlier chats</h1>
        <Problem text={s.error} />
        <div className="row-actions">
          <Button kind="primary" className="btn-lg" onClick={() => void api.setup.next()}>
            Try again
          </Button>
        </div>
      </>
    );
  if (!all)
    return (
      <>
        <h1 ref={title} tabIndex={-1}>Looking for earlier chats</h1>
        <p className="lede" role="status">
          <Spinner size={14} /> This only takes a moment.
        </p>
      </>
    );
  const total = all.reduce((n, p) => n + earlierCount(p), 0);
  const tools = [...new Set(all.flatMap((p) => Object.keys(p.others ?? {}).filter(isOtherSource)))];
  const projects = all.map((p) => ({
    ...p,
    others: Object.fromEntries(Object.entries(p.others ?? {}).filter(([id]) => isOtherSource(id) && enabledTools.includes(id))),
  })).filter((p) => earlierCount(p) > 0);
  const on = projects.filter((p) => !off.has(p.folder));
  const count = on.reduce((n, p) => n + earlierCount(p), 0);
  const others = tools.filter((id) => enabledTools.includes(id));
  const busy = s.busy !== null;
  return (
    <>
      <h1 ref={title} tabIndex={-1}>Bring in your earlier chats?</h1>
      <p className="lede">
        Pigeon found {plural(total, "chat")} on this {pcWord()}. {tools.length ? "Choose which tools and projects to bring in." : "Turn off any project you don’t want here."}
      </p>
      {!!s.earlierIssues?.length && (
        <p className="lede" role="status">Some histories were busy or unreadable in {list(s.earlierIssues.map((id) => importLabels[id]))}. Close those apps and try again from Settings → Chats.</p>
      )}
      <div className="checklist earlier scroll">
        {tools.map((id) => (
          <Row key={id} icon={<Icon name="layers" className="plain" />} title={importLabels[id]} detail={plural(all.reduce((n, p) => n + (p.others?.[id] ?? 0), 0), "chat") + SEP + "Questions and replies as text"}>
            <Toggle
              label={`From ${importLabels[id]}`}
              checked={enabledTools.includes(id)}
              disabled={busy}
              onChange={(on) => setEnabledTools((was) => on ? [...was, id] : was.filter((key) => key !== id))}
            />
          </Row>
        ))}
        {projects.map((p) => (
          <Row key={p.folder} icon={<Icon name="folder" className="plain" />} title={p.name} detail={`${p.shown}${SEP}${counts(p)}`}>
            <Toggle
              label={`Bring in ${p.name}`}
              checked={!off.has(p.folder)}
              disabled={busy}
              onChange={(v) =>
                setOff((was) => {
                  const now = new Set(was);
                  if (v) now.delete(p.folder);
                  else now.add(p.folder);
                  return now;
                })
              }
            />
          </Row>
        ))}
      </div>
      <Problem text={s.error} />
      <div className="row-actions">
        <Button kind="primary" className="btn-lg" disabled={busy || !count} onClick={() => void api.setup.bringIn(on.map((p) => p.folder), others)}>
          {s.busy === "import" && <Spinner size={14} />}
          {s.busy === "import" ? "Bringing them in…" : count ? `Bring in ${plural(count, "chat")}` : "Bring in chats"}
        </Button>
        <Button kind="plain" className="btn-lg" disabled={busy} onClick={() => void api.setup.bringIn([])}>
          Not now
        </Button>
      </div>
      <div className="foot">Nothing is uploaded unless you turn on sync, which comes next.</div>
    </>
  );
}

export function FirstRun({ s }: { s: SetupState }) {
  const [adding, setAdding] = useState(false);
  const [remote, setRemote] = useState("");
  const title = useRef<HTMLHeadingElement>(null);
  const win = useFittedWindow(`${JSON.stringify(s)}${adding}`);
  // A new screen is read out from its title.
  useEffect(() => title.current?.focus(), [s.screen]);

  // Those that will be installed: what Pigeon itself needs, and whoever you chose.
  const missing = s.tools.filter((t) => t.state === "missing" && t.id !== "parts" && (!isChat(t.id) || s.chosen.includes(t.id)));
  // On the screens after that, whoever you didn't choose isn't there.
  const shown = s.tools.filter((t) => t.state !== "missing");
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
    const anyone = s.tools.some((t) => isChat(t.id) && (t.state === "here" || s.chosen.includes(t.id)));
    body = (
      <>
        <h1 ref={title} tabIndex={-1}>What do you want to chat with?</h1>
        <p className="lede">Pick one or more. Each uses the plan you already pay for, and you can add the others later.</p>
        <div className="checklist">
          {s.tools.map(
            (t) =>
              isChat(t.id) && (
                <Row key={t.id} icon={<Icon name={`logo-${CHAT[t.id].logo}`} className={`logo logo-${CHAT[t.id].logo}`} />} title={CHAT[t.id].name} detail={t.state === "here" ? `${TOOL[t.id].name} is already on this ${pcWord()}` : `Installs ${TOOL[t.id].name}`}>
                  {t.state === "here" ? <Icon name="circle-check" className="ok" label="Ready" /> : <Toggle label={CHAT[t.id].name} checked={s.chosen.includes(t.id)} onChange={(v) => void api.setup.choose(t.id as ChatToolId, v)} />}
                </Row>
              ),
          )}
        </div>
        <div className="also">Pigeon also needs</div>
        <div className="checklist">
          {s.tools.map((t) => !isChat(t.id) && t.id !== "parts" && <ToolRow key={t.id} t={t} next={false} />)}
        </div>
        <div className="row-actions">
          <Button kind="primary" className="btn-lg" disabled={!anyone} onClick={() => void api.setup.install()}>
            {missing.length === 0 ? "Continue" : missing.length === 1 ? `Install ${TOOL[missing[0].id].name}` : `Install ${missing.length} tools`}
          </Button>
          <Button kind="plain" className="btn-lg" onClick={() => void api.setup.next()}>
            I’ll do it myself
          </Button>
        </div>
        <div className="foot">
          {!anyone ? "Choose at least one to go on." : missing.length ? `${missing.length === 1 ? "It comes" : "They come"} from ${list(missing.map((t) => MAKER[t.id]))}.${missing.some((t) => t.id === "git" || t.id === "node") ? " Windows may ask for your permission." : ""}` : "Everything it needs is already here."}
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
          {shown.map((t) => (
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
    const who = list(ids.map((id) => (id === "parts" ? "Claude" : isChat(id) ? CHAT[id].name : "")).filter((x, i, a) => x && a.indexOf(x) === i));
    const why = ids.includes("git") ? "Chats don’t sync, and Pigeon can’t update, until Git is here." : who ? `You can read your chats. Chatting with ${who} waits until this is here.` : "Chats in Pigeon still sync. Ones in a terminal won’t until Node.js is here.";
    body = (
      <>
        <h1 ref={title} tabIndex={-1}>{failed.length === 1 ? (ids[0] === "parts" ? "One part didn’t install" : "One tool didn’t install") : `${failed.length} things didn’t install`}</h1>
        <p className="lede">{failed.length === shown.length ? "Nothing on this PC has changed." : "Everything else is ready."}</p>
        <div className="checklist">
          {shown.map((t) => (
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
  } else if (s.screen === "import") {
    body = <EarlierChats s={s} title={title} />;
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
  codex: "https://developers.openai.com/codex/cli",
  agy: "https://antigravity.google/cli",
};

const Problem = ({ text }: { text: string | null }) => (text ? <p className="ws-error" role="alert">{text}</p> : null);
