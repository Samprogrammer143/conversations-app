// Workspaces in the window: the switcher at the top of the sidebar, and the sheet
// that adds one (or sets up on this PC one another PC already has).

import { useEffect, useRef, useState } from "react";
import type { PersonSummary, WorkspaceInfo } from "../../shared/types";
import { AppMark } from "../components/AppMark";
import { Icon } from "../components/Icon";
import { Button, IconButton, Spinner, Toggle } from "../components/controls";
import { api } from "../lib/api";
import { ctrlLabel, keyLabel } from "../lib/keys";
import { pcWord } from "../lib/platform";
import { useStore } from "../lib/store";
import { ForWhom, WhoAreYou } from "./People";

/** Switches, after a word when chats are running here (the switch restarts the app, which stops them). */
export async function switchWorkspace(w: WorkspaceInfo, force = false) {
  const s = useStore.getState();
  if (!w.setUp) {
    s.openAddWorkspace(w);
    return;
  }
  const r = await api.workspace.switch(w.id, force);
  // Open in a window of its own already: that window came forward, this one stays.
  if (r.ok && r.elsewhere) return;
  if (r.ok) {
    useStore.setState({ switchingTo: w.name });
    return;
  }
  if (r.running) {
    s.toast({ text: `${r.running} chat${r.running === 1 ? " is" : "s are"} running here; switching stops ${r.running === 1 ? "it" : "them"}.`, icon: "alert", actionLabel: "Switch anyway", onAction: () => void switchWorkspace(w, true), durationMs: 10_000 });
  } else s.toast({ text: r.err ?? "Couldn't switch", icon: "alert" });
}

/** Opens a workspace in a window of its own, beside this one (or brings its window forward). */
export async function openWorkspaceWindow(w: WorkspaceInfo) {
  const s = useStore.getState();
  if (!w.setUp) {
    s.openAddWorkspace(w);
    return;
  }
  const r = await api.workspace.openWindow(w.id);
  if (!r.ok) s.toast({ text: r.err ?? "Its window didn't open", icon: "alert" });
  else if (!r.already) s.toast({ text: `Opening ${w.name}…`, icon: "check", durationMs: 4000 });
}

const initial = (name: string) => name.trim().charAt(0).toUpperCase() || "?";

/** Opens the Sign in sheet for a workspace's Claude account. */
export function signInWorkspace(w: { id: string | null; name: string }) {
  // One at a time: a second click while the sheet is open does nothing.
  if (useStore.getState().signingIn) return;
  useStore.setState({ signingIn: { id: w.id, name: w.name } });
}

/**
 * Signs a workspace in to its Claude account: Claude's sign-in opens in the browser,
 * and the code it ends on is pasted here. No terminal.
 */
export function SignInSheet() {
  const target = useStore((s) => s.signingIn);
  const [step, setStep] = useState<"starting" | "code" | "checking" | "done" | "failed">("starting");
  const [id, setId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Once signed in, nothing that arrives later turns the sheet into a failure.
  const doneRef = useRef(false);
  useEffect(() => {
    doneRef.current = step === "done";
  }, [step]);
  useEffect(() => {
    if (!target) return;
    let live = true;
    setStep("starting");
    setId(target.id);
    setName(target.name);
    setUrl(null);
    setCode("");
    setError(null);
    setEmail(null);
    void api.workspace.signIn(target.id).then((r) => {
      // Closed before it started: the sign-in that did start ends here.
      if (!live) {
        if (r.ok && r.id) void api.workspace.signInCancel(r.id);
        return;
      }
      if (r.id) setId(r.id);
      if (r.name) setName(r.name);
      if (r.ok && r.url) {
        setUrl(r.url);
        setStep("code");
      } else {
        setError(r.err ?? "The sign-in didn't start");
        setStep("failed");
      }
    });
    return () => {
      live = false;
    };
  }, [target, attempt]);
  // The browser usually finishes the sign-in itself: then there's no code to paste.
  useEffect(
    () =>
      api.on("signin-finished", (r) => {
        if (!target || r.id !== id) return;
        if (r.ok) {
          setEmail(r.email ?? null);
          setStep("done");
          void useStore.getState().loadWorkspaces();
        } else if (step !== "checking") {
          setError(r.err || "The sign-in didn't finish");
          setStep("failed");
        }
      }),
    [target, id, step],
  );
  if (!target) return null;
  // The first workspace, never given a name: there's only one account to speak of.
  const alone = target.id === "main" && (name === "Main" || name === "");
  const close = () => {
    if (id && step !== "done") void api.workspace.signInCancel(id);
    useStore.setState({ signingIn: null });
  };
  const submit = async () => {
    if (!id || !code.trim()) return;
    setStep("checking");
    setError(null);
    const r = await api.workspace.signInCode(id, code);
    if (r.ok) {
      setEmail(r.email ?? null);
      setStep("done");
      void useStore.getState().loadWorkspaces();
    } else if (!doneRef.current) {
      setError(r.err ?? "That didn't work");
      // The sign-in ends with a wrong code: a new one starts for the next try.
      setStep("failed");
    }
  };
  return (
    <div className="scrim">
      <div className="sheet ws-sheet ws-rename" role="dialog" aria-modal="true" aria-labelledby="ws-signin-title">
        {step !== "checking" && <IconButton icon="x" label="Close" className="close" onClick={close} />}
        <h1 id="ws-signin-title">{step === "done" ? `${alone ? "Claude" : name} is signed in` : alone ? "Sign in to your Claude account" : `Sign in to ${name}'s Claude account`}</h1>
        {step === "starting" && (
          <p className="foot">
            <Spinner size={12} /> Opening Claude's sign-in in your browser…
          </p>
        )}
        {(step === "code" || step === "checking") && (
          <>
            <p className="lede">Sign in in your browser {alone ? "with your Claude account" : `with the account for ${name}`}. This finishes by itself; if Claude shows a code instead, paste it here.</p>
            <div className="ws-form">
              <label>
                <span>Code</span>
                <input
                  type="text"
                  value={code}
                  autoFocus
                  spellCheck={false}
                  disabled={step === "checking"}
                  onChange={(e) => setCode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void submit();
                    if (e.key === "Escape") close();
                  }}
                />
              </label>
              {url && (
                <p className="ws-hint">
                  Browser didn't open?{" "}
                  <button type="button" className="link" onClick={() => void api.app.openExternal(url)}>
                    Open the sign-in page
                  </button>
                </p>
              )}
            </div>
            <div className="row-actions">
              <Button kind="primary" disabled={step === "checking" || !code.trim()} onClick={() => void submit()}>
                {step === "checking" ? (
                  <>
                    <Spinner size={14} /> Signing in…
                  </>
                ) : (
                  "Sign in"
                )}
              </Button>
              <Button kind="plain" disabled={step === "checking"} onClick={close}>
                Cancel
              </Button>
            </div>
          </>
        )}
        {step === "failed" && (
          <>
            {error && <p className="ws-error" role="alert">{error}</p>}
            <div className="row-actions">
              <Button kind="primary" onClick={() => setAttempt((a) => a + 1)}>
                Try again
              </Button>
              <Button kind="plain" onClick={close}>
                Close
              </Button>
            </div>
          </>
        )}
        {step === "done" && (
          <>
            <p className="lede">{email ? `Signed in as ${email}. ` : ""}Chats in {name} use this account now.</p>
            <div className="row-actions">
              <Button kind="primary" autoFocus onClick={close}>
                Done
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Brings a disconnected workspace back into Conversations, and goes to it. */
async function reconnectWorkspace(w: WorkspaceInfo) {
  const r = await api.workspace.reconnect(w.id);
  if (!r.ok) {
    useStore.getState().toast({ text: r.err ?? "Couldn't reconnect it", icon: "alert" });
    return;
  }
  await useStore.getState().loadWorkspaces();
  if (!r.synced) {
    // Never synced on this PC: its chats show only when you go to it, and stay on this PC.
    useStore.getState().toast({ text: `${w.name} is back in this menu. Its chats aren't synced on this ${pcWord()}.`, icon: "check", actionLabel: `Switch to ${w.name}`, onAction: () => void switchWorkspace({ ...w, disconnected: false }), durationMs: 10_000 });
    return;
  }
  void switchWorkspace({ ...w, disconnected: false });
}

export function WorkspaceSwitcher() {
  const ws = useStore((s) => s.workspaces);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  const current = ws?.workspaces.find((w) => w.id === ws.current);
  const all = ws?.workspaces ?? [];
  // Disconnected ones (left out of Conversations on this PC) only offer to come back.
  const list = all.filter((w) => !w.disconnected);
  const off = all.filter((w) => w.disconnected);
  const setUp = list.filter((w) => w.setUp);
  // Conversations always shows one: the current one can go only when another is set up here.
  const canDisconnect = !!current && setUp.some((w) => w.id !== current.id);
  type Item = { w: WorkspaceInfo } | { signin: true } | { rename: true } | { disconnect: true } | { add: true } | { reconnect: WorkspaceInfo };
  const items: Item[] = [...list.map((w) => ({ w })), ...(current ? [{ signin: true as const }] : []), { rename: true as const }, ...(canDisconnect ? [{ disconnect: true as const }] : []), { add: true as const }, ...off.map((w) => ({ reconnect: w }))];
  const run = (i: number) => {
    const it = items[i];
    setOpen(false);
    if ("add" in it) useStore.getState().openAddWorkspace(null);
    else if ("signin" in it) {
      if (current) signInWorkspace(current);
    }
    else if ("rename" in it) useStore.setState({ renamingWorkspace: true });
    else if ("disconnect" in it) useStore.setState({ disconnectingWorkspace: current ?? null });
    else if ("reconnect" in it) void reconnectWorkspace(it.reconnect);
    else if (it.w.id !== ws?.current) void switchWorkspace(it.w);
  };
  const at = (pred: (it: Item) => boolean) => items.findIndex(pred);
  return (
    <div className="ws-switcher" ref={ref}>
      <button
        type="button"
        className="ws-button no-drag"
        aria-haspopup="menu"
        aria-expanded={open}
        title={`Switch workspace (${ctrlLabel("Ctrl+Shift+1, 2, …")})`}
        onClick={() => {
          setActive(Math.max(0, list.findIndex((w) => w.id === ws?.current)));
          // Which ones are open in other windows may have changed since.
          if (!open) void useStore.getState().loadWorkspaces();
          setOpen(!open);
        }}
      >
        {all.length > 1 && current ? (
          <span className="app-icon ws-badge" aria-hidden>
            {initial(current.name)}
          </span>
        ) : (
          <AppMark size={20} />
        )}
        <span className="ws-name ellipsis">{current?.name ?? "Pigeon"}</span>
        <Icon name="chevrons-up-down" size={13} className="ws-chev" />
      </button>
      {open && (
        <div
          className="menu ws-menu"
          role="menu"
          tabIndex={-1}
          ref={(el) => el?.focus()}
          onKeyDown={(e) => {
            if (e.key === "Escape") setOpen(false);
            if (e.key === "ArrowDown") setActive((a) => (a + 1) % items.length);
            if (e.key === "ArrowUp") setActive((a) => (a - 1 + items.length) % items.length);
            // Shift+Enter on a workspace: in a window of its own.
            if (e.key === "Enter" && e.shiftKey) {
              const it = items[active];
              if (it && "w" in it && it.w.id !== ws?.current) {
                setOpen(false);
                void openWorkspaceWindow(it.w);
                return;
              }
            }
            if (e.key === "Enter") run(active);
          }}
        >
          {list.map((w, i) => {
            // Another set-up workspace can open in a window of its own, beside this one.
            const ownWindow = w.id !== ws?.current && w.setUp && !w.openElsewhere;
            return (
              <div key={w.id} className="ws-row" data-active={active === i} onMouseEnter={() => setActive(i)}>
                <button type="button" role="menuitemradio" aria-checked={w.id === ws?.current} className="menu-item ws-item" data-active={active === i} data-window={ownWindow || undefined} onClick={() => run(i)}>
                  <span className="app-icon ws-badge small" aria-hidden>
                    {initial(w.name)}
                  </span>
                  <span className="ws-item-text">
                    <span className="ellipsis">{w.name}</span>
                    {!w.setUp ? <span className="ws-sub">On another PC · set up here</span> : w.openElsewhere ? <span className="ws-sub">Already open in another window</span> : !w.signedIn ? <span className="ws-sub">Not signed in</span> : w.account ? <span className="ws-sub ellipsis">{w.account}</span> : null}
                  </span>
                  {w.id === ws?.current ? <Icon name="check" /> : w.setUp ? <span className="shortcut">{ctrlLabel(`Ctrl+Shift+${setUp.indexOf(w) + 1}`)}</span> : null}
                </button>
                {ownWindow && (
                  <button
                    type="button"
                    className="ws-window"
                    tabIndex={-1}
                    aria-label={`Open ${w.name} in a new window`}
                    title={`Open in a new window (${keyLabel("Shift+Enter")})`}
                    onClick={() => {
                      setOpen(false);
                      void openWorkspaceWindow(w);
                    }}
                  >
                    <Icon name="square-arrow-out-up-right" size={14} />
                  </button>
                )}
              </div>
            );
          })}
          <div className="menu-sep" role="separator" />
          {([
            ["signin", "lock", current?.signedIn ? `Change ${current.name}'s Claude account…` : `Sign in to ${current?.name ?? "this workspace"}…`],
            ["rename", "pencil", `Rename ${current?.name ?? "this workspace"}…`],
            ["disconnect", "unlink", `Disconnect ${current?.name ?? "this workspace"}…`],
            ["add", "plus", "Add workspace…"],
          ] as const).map(([key, icon, label]) => {
            const i = at((it) => key in it);
            return i < 0 ? null : (
              <button key={key} type="button" role="menuitem" className="menu-item" data-active={active === i} onMouseEnter={() => setActive(i)} onClick={() => run(i)}>
                <Icon name={icon} />
                {label}
              </button>
            );
          })}
          {off.length > 0 && (
            <>
              <div className="menu-sep" role="separator" />
              <div className="menu-label">Not in Pigeon on this {pcWord()}</div>
              {off.map((w) => {
                const i = at((it) => "reconnect" in it && it.reconnect.id === w.id);
                return (
                  <button key={w.id} type="button" role="menuitem" className="menu-item ws-item" data-active={active === i} onMouseEnter={() => setActive(i)} onClick={() => run(i)}>
                    <span className="app-icon ws-badge small off" aria-hidden>
                      {initial(w.name)}
                    </span>
                    <span className="ws-item-text">
                      <span className="ellipsis">{w.name}</span>
                      <span className="ws-sub">Disconnected · reconnect</span>
                    </span>
                  </button>
                );
              })}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Adds a workspace: its name and repository, then its Claude account, then a switch to it. */
type SetupStep = "form" | "working" | "for" | "who" | "signin" | "codex" | "chats" | "importing" | "ready";
type ChatSource = { chats: number; projects: { folder: string; chats: number }[]; since: string | null };
const sinceText = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: new Date(iso).getFullYear() === new Date().getFullYear() ? undefined : "numeric" }) : "");
const folderName = (f: string) => f.split(/[\\/]/).filter(Boolean).pop() ?? f;

/** Where the set-up has got to (Figma W1): the repository, Claude, ChatGPT, the chats. */
function SetupSteps({ name, claude, codex, chats }: { name: string; claude: "done" | "now" | "skipped"; codex: "done" | "now" | "next" | "skipped"; chats: "now" | "next" }) {
  const row = (state: "done" | "now" | "next" | "skipped", t1: string, t2: string) => (
    <div className="check-row" aria-current={state === "now" ? "step" : undefined}>
      <Icon name={state === "done" ? "circle-check" : "circle-dashed"} className={state === "done" ? "ok" : "wait"} />
      <div>
        <div className="t1" style={state === "now" ? { fontWeight: 600 } : undefined}>{t1}</div>
        <div className="t2">{t2}</div>
      </div>
    </div>
  );
  return (
    <div className="checklist">
      {row("done", `${name}'s repository is set up`, "Private, on GitHub")}
      {row(claude === "skipped" ? "next" : claude, "Claude", claude === "done" ? "Signed in" : claude === "skipped" ? "Not signed in yet: Settings > Accounts" : "Sign in in your browser")}
      {row(codex === "skipped" ? "next" : codex, "ChatGPT for Codex", codex === "done" ? "Signed in" : codex === "skipped" ? "Skipped: Claude only for now" : "Opens in your browser; you come back here when it's done")}
      {row(chats, "Bring your chats", `From Claude Code and Codex on this ${pcWord()}`)}
    </div>
  );
}

export function AddWorkspaceSheet() {
  const sheet = useStore((s) => s.addWorkspace);
  const prefill = sheet?.prefill ?? null;
  const [name, setName] = useState("");
  const [remote, setRemote] = useState("");
  const [step, setStep] = useState<SetupStep>("form");
  const [error, setError] = useState<string | null>(null);
  const [id, setId] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [waitingSignIn, setWaitingSignIn] = useState(false);
  const [codexState, setCodexState] = useState<"done" | "skipped" | null>(null);
  const [waitingCodex, setWaitingCodex] = useState(false);
  const [plan, setPlan] = useState<{ claude: ChatSource | null; codex: ChatSource | null } | null>(null);
  const [useClaude, setUseClaude] = useState(true);
  const [useCodex, setUseCodex] = useState(true);
  const [picking, setPicking] = useState(false);
  const [left, setLeft] = useState<Set<string>>(new Set());
  const [brought, setBrought] = useState<string | null>(null);
  const [codexStarting, setCodexStarting] = useState(false);
  // Whom it's for (Figma T1, only asked for a new one) and who you are in it (T2).
  const [team, setTeam] = useState<{ people: PersonSummary[]; asked: boolean }>({ people: [], asked: false });
  // Each opening of the sheet: an answer that comes after it closed (or opened again) is dropped.
  const opening = useRef(0);
  // Each press of the ChatGPT sign-in (Skip calls the one under way off).
  const codexTry = useRef(0);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!sheet) return;
    setName(prefill?.name ?? "");
    setRemote(prefill?.remote ?? "");
    setStep("form");
    setError(null);
    setId(null);
    setSignedIn(false);
    setWaitingSignIn(false);
    setCodexState(null);
    setWaitingCodex(false);
    setPlan(null);
    setUseClaude(true);
    setUseCodex(true);
    setPicking(false);
    setLeft(new Set());
    setBrought(null);
    setCodexStarting(false);
    opening.current++;
  }, [sheet, prefill]);
  // A new step: the keyboard (and a screen reader) on its heading.
  useEffect(() => {
    if (step !== "working" && step !== "importing") title.current?.focus();
  }, [step]);

  // While the sheet waits on its sign-in, look every 2 s for the account to appear (not once it is closed).
  useEffect(() => {
    if (!sheet || step !== "signin" || !id || signedIn) return;
    const t = window.setInterval(async () => {
      const r = await api.workspace.list();
      if (r.workspaces.find((w) => w.id === id)?.signedIn) setSignedIn(true);
    }, 2000);
    return () => window.clearInterval(t);
  }, [sheet, step, id, signedIn]);
  // Signed in to Claude: on to ChatGPT.
  useEffect(() => {
    if (step === "signin" && signedIn) void toCodex();
  }, [step, signedIn]);
  // Waiting on ChatGPT: the sign-in's end is said, and looked for every 3 s as well.
  useEffect(() => {
    if (!sheet || step !== "codex" || !id || !waitingCodex) return;
    const check = async () => {
      if ((await api.workspace.codexStatus(id)).signedIn) {
        setCodexState("done");
        setWaitingCodex(false);
        void toChats();
      }
    };
    const off = api.on("workspace-codex", (r) => {
      if (r.id !== id) return;
      if (r.ok) void check();
      else {
        setWaitingCodex(false);
        setError("The ChatGPT sign-in didn't finish. Try again, or skip it.");
      }
    });
    const t = window.setInterval(() => void check(), 3000);
    return () => {
      off();
      window.clearInterval(t);
    };
  }, [sheet, step, id, waitingCodex]);

  if (!sheet) return null;
  // Closing calls off a ChatGPT sign-in still waiting (its Codex stops listening for the browser).
  const close = () => {
    if (id && step === "codex") void api.workspace.codexSignInCancel(id);
    useStore.setState({ addWorkspace: null });
  };
  const submit = async () => {
    setError(null);
    setStep("working");
    const r = await api.workspace.add({ id: prefill?.id, name, remote: remote.trim() });
    if (!r.ok || !r.id) {
      setError(r.err ?? "It couldn't be set up");
      setStep("form");
      return;
    }
    setId(r.id);
    void useStore.getState().loadWorkspaces();
    const w = (await api.workspace.list()).workspaces.find((x) => x.id === r.id);
    setSignedIn(!!w?.signedIn);
    const t = await api.workspace.team(r.id).catch(() => null);
    setTeam({ people: t?.people ?? [], asked: !!t && !t.on });
    setStep(!t?.supported || t.me ? "signin" : t.on ? "who" : t.fresh ? "for" : "signin");
  };
  const signIn = () => {
    if (!id) return;
    signInWorkspace({ id, name });
    setWaitingSignIn(true);
  };
  // ChatGPT next (Figma W1): only with Codex on this PC, and not already signed in.
  async function toCodex() {
    if (!id) return;
    const at = opening.current;
    setError(null);
    const s = await api.workspace.codexStatus(id);
    if (at !== opening.current) return;
    if (!s.installed) return void toChats();
    if (s.signedIn) {
      setCodexState("done");
      return void toChats();
    }
    setStep("codex");
  }
  const codexSignIn = async () => {
    if (!id || codexStarting) return;
    setError(null);
    setCodexStarting(true);
    const at = opening.current;
    const attempt = ++codexTry.current;
    const r = await api.workspace.codexSignIn(id).finally(() => setCodexStarting(false));
    // Closed, or skipped, while it started: the answer is for nothing on screen now.
    if (at !== opening.current || attempt !== codexTry.current) return;
    if (!r.ok) setError(r.err ?? "The ChatGPT sign-in didn't start");
    else setWaitingCodex(true);
  };
  const skipCodex = () => {
    // Called off even while it's still starting (so no page opens, and its Codex stops).
    if (id) void api.workspace.codexSignInCancel(id);
    codexTry.current++;
    setWaitingCodex(false);
    setCodexState("skipped");
    void toChats();
  };
  // Then the chats (Figma W2): only what this PC has.
  async function toChats() {
    if (!id) return;
    const at = opening.current;
    setError(null);
    const p = await api.workspace.importPlan(id).catch(() => null);
    if (at !== opening.current) return;
    if (!p || (!p.claude && !p.codex)) return void setStep("ready");
    setPlan(p);
    // Nothing comes over until you say so, and you see which projects (another account's repository).
    setUseClaude(false);
    setUseCodex(false);
    setPicking(true);
    setStep("chats");
  }
  const projects = (() => {
    const by = new Map<string, number>();
    for (const [on, src] of [[useClaude, plan?.claude], [useCodex, plan?.codex]] as const) if (on && src) for (const p of src.projects) by.set(p.folder, (by.get(p.folder) ?? 0) + p.chats);
    return [...by].map(([folder, chats]) => ({ folder, chats })).sort((a, b) => b.chats - a.chats);
  })();
  const chosenCount = projects.filter((p) => !left.has(p.folder)).reduce((n, p) => n + p.chats, 0);
  const runImport = async () => {
    if (!id) return;
    setError(null);
    setStep("importing");
    const folders = left.size ? projects.filter((p) => !left.has(p.folder)).map((p) => p.folder) : null;
    const r = await api.workspace.importChats(id, { claude: useClaude, codex: useCodex, folders });
    if (!r.ok) {
      setError(r.err ?? "They couldn't be brought over");
      setStep("chats");
      return;
    }
    const n = (r.claude ?? 0) + (r.codex ?? 0);
    const missed = r.skipped ? ` ${r.skipped} couldn't be read and ${r.skipped === 1 ? "was" : "were"} left out.` : "";
    setBrought((n ? `${n} chat${n === 1 ? "" : "s"} brought over. They go up to ${name}'s repository in the background.` : "Nothing new to bring over.") + missed);
    setStep("ready");
  };
  const switchNow = async (ownWindow = false) => {
    const list = await api.workspace.list();
    const w = list.workspaces.find((x) => x.id === id);
    close();
    if (w) void (ownWindow ? openWorkspaceWindow(w) : switchWorkspace(w));
  };
  const steps = (now: "codex" | "chats") => (
    <SetupSteps name={name} claude={signedIn ? "done" : "skipped"} codex={now === "codex" ? "now" : codexState === "done" ? "done" : "skipped"} chats={now === "chats" ? "now" : "next"} />
  );
  const busy = step === "working" || step === "importing";
  return (
    <div className="scrim">
      <div className="sheet ws-sheet" role="dialog" aria-modal="true" aria-labelledby="ws-title">
        {!busy && <IconButton icon="x" label="Close" className="close" onClick={close} />}
        <div className="welcome-icon" aria-hidden>
          <AppMark size={72} />
        </div>
        {step === "form" || step === "working" ? (
          <>
            <h1 id="ws-title" ref={title} tabIndex={-1}>{prefill ? `Set up ${prefill.name} on this ${pcWord()}` : "Add a workspace"}</h1>
            <p className="lede">{prefill ? "Its conversations come down from its repository, and you sign in to its Claude account." : "A workspace is one Claude account with its own conversations, synced through its own private GitHub repository."}</p>
            <div className="ws-form">
              <label>
                <span>Name</span>
                <input type="text" value={name} placeholder="Work" maxLength={40} disabled={!!prefill || step === "working"} onChange={(e) => setName(e.target.value)} autoFocus={!prefill} />
              </label>
              <label>
                <span>Repository</span>
                <input type="text" value={remote} placeholder="https://github.com/you/work-conversations" disabled={!!prefill || step === "working"} onChange={(e) => setRemote(e.target.value)} spellCheck={false} />
              </label>
              <p className="ws-hint">An empty private repository is fine: this sets it up. Your other workspaces don't change.</p>
            </div>
            {error && <p className="ws-error" role="alert">{error}</p>}
            <div className="row-actions">
              <Button kind="primary" disabled={step === "working" || !name.trim() || !remote.trim()} onClick={() => void submit()}>
                {step === "working" ? (
                  <>
                    <Spinner size={14} /> Setting up…
                  </>
                ) : (
                  "Set up"
                )}
              </Button>
            </div>
          </>
        ) : step === "for" ? (
          <ForWhom workspace={name} onDone={(isTeam) => setStep(isTeam ? "who" : "signin")} />
        ) : step === "who" && id ? (
          <WhoAreYou id={id} workspace={name} people={team.people} onDone={() => setStep("signin")} onBack={team.asked ? () => setStep("for") : undefined} />
        ) : step === "signin" ? (
          <>
            <h1 id="ws-title" ref={title} tabIndex={-1}>{`Sign in to ${name}'s Claude account`}</h1>
            <p className="lede">Claude's sign-in opens in your browser. Sign in with the account for this workspace, then paste the code it shows.</p>
            {error && <p className="ws-error" role="alert">{error}</p>}
            <div className="row-actions">
              <Button kind="primary" icon="square-terminal" onClick={() => void signIn()}>
                {waitingSignIn ? "Open the sign-in again" : "Sign in"}
              </Button>
              <Button kind="plain" onClick={() => void toCodex()}>
                Later
              </Button>
            </div>
            {waitingSignIn && (
              <p className="foot" role="status">
                <Spinner size={12} /> Waiting for the sign-in…
              </p>
            )}
          </>
        ) : step === "codex" ? (
          <>
            <h1 id="ws-title" ref={title} tabIndex={-1}>Sign in to ChatGPT for Codex</h1>
            <p className="lede">{`Codex in ${name} uses its own ChatGPT account, apart from your other workspaces. Skip it to use Claude only; you can sign in later in Settings > Accounts.`}</p>
            {steps("codex")}
            {error && <p className="ws-error" role="alert">{error}</p>}
            <div className="row-actions">
              <Button kind="primary" disabled={codexStarting} onClick={() => void codexSignIn()}>
                {waitingCodex ? "Open the sign-in again" : "Sign in to ChatGPT"}
              </Button>
              <Button kind="plain" onClick={skipCodex}>
                Skip: Claude only
              </Button>
            </div>
            <p className="foot" role="status">
              {waitingCodex ? (
                <>
                  <Spinner size={12} /> Waiting for the sign-in…
                </>
              ) : (
                `The app never sees your ChatGPT password: Codex keeps the sign-in on this ${pcWord()}.`
              )}
            </p>
          </>
        ) : step === "chats" || step === "importing" ? (
          <>
            <h1 id="ws-title" ref={title} tabIndex={-1}>{`Bring your chats into ${name}?`}</h1>
            <p className="lede">{`Chats you've had on this ${pcWord()}, copied into ${name}'s list. The originals stay where they are.`}</p>
            <p className="ws-hint">{`Everything in them comes too: what you pasted, and what the tools printed. Leave out projects that aren't for ${name}.`}</p>
            <div className="checklist">
              {plan?.claude && (
                <div className="check-row">
                  <Icon name="logo-claude" className="logo logo-claude" />
                  <div style={{ flex: 1 }}>
                    <div className="t1">From Claude Code</div>
                    <div className="t2">{`${plan.claude.chats} chat${plan.claude.chats === 1 ? "" : "s"} in ${plan.claude.projects.length} project${plan.claude.projects.length === 1 ? "" : "s"} · ${sinceText(plan.claude.since)} to today`}</div>
                  </div>
                  <Toggle label="From Claude Code" checked={useClaude} disabled={busy} onChange={setUseClaude} />
                </div>
              )}
              {plan?.codex && (
                <div className="check-row">
                  <Icon name="logo-openai" className="logo logo-openai" />
                  <div style={{ flex: 1 }}>
                    <div className="t1">From Codex</div>
                    <div className="t2">{`${plan.codex.chats} chat${plan.codex.chats === 1 ? "" : "s"} in ${plan.codex.projects.length} project${plan.codex.projects.length === 1 ? "" : "s"}${plan.codex.since ? ` · ${sinceText(plan.codex.since)} to today` : ""}`}</div>
                  </div>
                  <Toggle label="From Codex" checked={useCodex} disabled={busy} onChange={setUseCodex} />
                </div>
              )}
              <div className="check-row">
                <Icon name="layers" className="wait" />
                <div style={{ flex: 1 }}>
                  <div className="t1">Projects</div>
                  <div className="t2">
                    {left.size ? `${projects.length - projects.filter((p) => left.has(p.folder)).length} of ${projects.length}` : `All ${projects.length}`}
                    {" · "}
                    <button type="button" className="link" disabled={busy} aria-expanded={picking} onClick={() => setPicking(!picking)}>
                      {picking ? "Done" : "Choose…"}
                    </button>
                  </div>
                  {picking && (
                    <ul className="ws-projects" aria-label="Projects to bring over">
                      {projects.map((p) => (
                        <li key={p.folder}>
                          <label title={p.folder}>
                            <input
                              type="checkbox"
                              checked={!left.has(p.folder)}
                              disabled={busy}
                              onChange={(e) => {
                                const next = new Set(left);
                                if (e.target.checked) next.delete(p.folder);
                                else next.add(p.folder);
                                setLeft(next);
                              }}
                            />
                            <span className="ellipsis">{folderName(p.folder)}</span>
                            <span className="n">{p.chats}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
              {plan?.claude && plan?.codex && (
                <div className="check-row">
                  <Icon name="layers" className="wait" />
                  <div>
                    <div className="t1">Both: one list</div>
                    <div className="t2">Chats from either sit together by project and date. Each keeps its model; you can carry any on with Claude or Codex.</div>
                  </div>
                </div>
              )}
            </div>
            {error && <p className="ws-error" role="alert">{error}</p>}
            <div className="row-actions">
              <Button kind="primary" disabled={busy || chosenCount === 0 || (!useClaude && !useCodex)} onClick={() => void runImport()}>
                {step === "importing" ? (
                  <span role="status">
                    <Spinner size={14} /> Bringing them over…
                  </span>
                ) : !useClaude && !useCodex ? (
                  "Choose what to bring"
                ) : (
                  `Import ${chosenCount} chat${chosenCount === 1 ? "" : "s"}`
                )}
              </Button>
              <Button kind="plain" disabled={busy} onClick={() => setStep("ready")}>
                Skip
              </Button>
            </div>
            <p className="foot">{`They go up to ${name}'s private repository, so your other ${pcWord()}s get them too.`}</p>
          </>
        ) : (
          <>
            <h1 id="ws-title" ref={title} tabIndex={-1}>{`${name} is ready`}</h1>
            <p className="lede">
              {brought ? `${brought} ` : ""}
              {signedIn ? `Switch this window to ${name}, or open it in a window of its own beside this one.` : `Sign in to its Claude account any time in Settings > Accounts.`}
            </p>
            <div className="row-actions">
              <Button kind="primary" onClick={() => void switchNow()}>
                Switch to {name}
              </Button>
              <Button kind="plain" onClick={() => void switchNow(true)}>
                Open in a new window
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Renames the workspace this window is in. */
export function RenameWorkspaceSheet() {
  const open = useStore((s) => s.renamingWorkspace);
  const ws = useStore((s) => s.workspaces);
  const current = ws?.workspaces.find((w) => w.id === ws.current);
  const [name, setName] = useState("");
  useEffect(() => {
    if (open) setName(current?.name ?? "");
  }, [open, current?.name]);
  if (!open || !current) return null;
  const close = () => useStore.setState({ renamingWorkspace: false });
  const save = async () => {
    if (!name.trim()) return;
    await api.workspace.rename(current.id, name.trim());
    await useStore.getState().loadWorkspaces();
    close();
  };
  return (
    <div className="scrim">
      <div className="sheet ws-sheet ws-rename" role="dialog" aria-modal="true" aria-labelledby="ws-rename-title">
        <IconButton icon="x" label="Close" className="close" onClick={close} />
        <h1 id="ws-rename-title">Rename workspace</h1>
        <div className="ws-form">
          <label>
            <span>Name</span>
            <input
              type="text"
              value={name}
              maxLength={40}
              autoFocus
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void save();
                if (e.key === "Escape") close();
              }}
            />
          </label>
        </div>
        <div className="row-actions">
          <Button kind="primary" disabled={!name.trim()} onClick={() => void save()}>
            Save
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Leaves the workspace the app is in out of Conversations on this PC, and switches to
 * another one. Its Claude Code folder and chats stay exactly as they are.
 */
export function DisconnectWorkspaceSheet() {
  const w = useStore((s) => s.disconnectingWorkspace);
  const ws = useStore((s) => s.workspaces);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setBusy(false);
    setError(null);
  }, [w]);
  if (!w) return null;
  const next = ws?.workspaces.find((x) => x.id !== w.id && x.setUp && !x.disconnected);
  const close = () => useStore.setState({ disconnectingWorkspace: null });
  const go = async (force = false) => {
    setBusy(true);
    setError(null);
    const r = await api.workspace.disconnect(w.id, force);
    if (r.ok) {
      close();
      if (r.switchedTo) useStore.setState({ switchingTo: r.switchedTo });
      else void useStore.getState().loadWorkspaces();
      return;
    }
    setBusy(false);
    if (r.running) {
      close();
      useStore.getState().toast({ text: `${r.running} chat${r.running === 1 ? " is" : "s are"} running here; disconnecting stops ${r.running === 1 ? "it" : "them"}.`, icon: "alert", actionLabel: "Disconnect anyway", onAction: () =>
          void api.workspace.disconnect(w.id, true).then((x) => {
            if (x.ok && x.switchedTo) useStore.setState({ switchingTo: x.switchedTo });
            else if (!x.ok) useStore.getState().toast({ text: x.err ?? "Couldn't disconnect it", icon: "alert" });
          }),
        durationMs: 10_000,
      });
    } else setError(r.err ?? "Couldn't disconnect it");
  };
  return (
    <div className="scrim">
      <div className="sheet ws-sheet ws-rename" role="dialog" aria-modal="true" aria-labelledby="ws-off-title">
        <IconButton icon="x" label="Close" className="close" onClick={close} />
        <h1 id="ws-off-title">Disconnect {w.name}?</h1>
        <p className="lede">
          Pigeon stops showing and syncing {w.name}'s chats on this {pcWord()}{next ? `, and switches to ${next.name}` : ""}. Nothing is deleted: Claude Code keeps them as they are, and you can reconnect {w.name} from this menu any time.
        </p>
        {error && <p className="ws-error" role="alert">{error}</p>}
        <div className="row-actions">
          <Button kind="primary" disabled={busy} onClick={() => void go()}>
            {busy ? (
              <>
                <Spinner size={14} /> Disconnecting…
              </>
            ) : (
              "Disconnect"
            )}
          </Button>
          <Button kind="plain" disabled={busy} onClick={close}>
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
}

/** While the app restarts into another workspace. */
export function SwitchingOverlay() {
  const to = useStore((s) => s.switchingTo);
  if (!to) return null;
  return (
    <div className="scrim ws-switching" role="status">
      <div className="ws-switching-card">
        <Spinner size={18} /> Switching to {to}…
      </div>
    </div>
  );
}
