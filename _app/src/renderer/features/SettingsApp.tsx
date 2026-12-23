import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AgyAccount, AppInfo, CodexAccount, Settings, SidebarData, SyncStatus, WorkspaceInfo } from "../../shared/types";
import type { BrowserPreferenceChange, BrowserPreferences, ChatSource, PasswordImportPreview, PasswordSyncStatus, SavedLoginInfo } from "../../shared/api";
import { Icon } from "../components/Icon";
import { ConfirmSheet, type Confirm } from "../components/ConfirmSheet";
import { Button, Segmented, Toggle } from "../components/controls";
import { api } from "../lib/api";
import { SEP, bytes, plural } from "../lib/format";
import { ctrlLabel, isMac, keyLabel } from "../lib/keys";
import { pcWord } from "../lib/platform";
import { ISSUES_URL, reportProblemUrl } from "../../shared/links";
import { SignInSheet, signInWorkspace } from "./Workspaces";
import { Picker } from "../components/Picker";

type Section = "general" | "shortcuts" | "about" | "accounts" | "chats" | "sync" | "browser" | "passwords" | "keys" | "security";
// Two groups (Figma "Settings tidy-up" S0): this app on this PC, then the workspace chosen at the
// top of its group, which every page below it is for.
const APP_SECTIONS: { id: Section; label: string; icon: string }[] = [
  { id: "general", label: "General", icon: "settings" },
  { id: "shortcuts", label: "Shortcuts", icon: "keyboard" },
  { id: "about", label: "About", icon: "info" },
];
const WORKSPACE_SECTIONS: { id: Section; label: string; icon: string }[] = [
  { id: "accounts", label: "Accounts", icon: "circle-user-round" },
  { id: "chats", label: "Chats", icon: "message-square" },
  { id: "sync", label: "Sync & folders", icon: "refresh-cw" },
  { id: "browser", label: "Browser", icon: "globe" },
  { id: "passwords", label: "Passwords", icon: "lock" },
  { id: "keys", label: "API keys", icon: "key-round" },
  { id: "security", label: "PCs & security", icon: "shield-check" },
];
const SECTIONS = [...APP_SECTIONS, ...WORKSPACE_SECTIONS];
// Links from before the Claude Code page became Chats.
const OLD_SECTIONS: Record<string, Section> = { claude: "chats", appearance: "general", folders: "sync" };

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="s-group">
      {title && <div className="s-group-title">{title}</div>}
      <div className="s-card">{children}</div>
    </section>
  );
}

/** Updates: automatic (the default) or only when you check; and a check now. */
function Updates() {
  const [state, setState] = useState<{ on: boolean; available: boolean } | null>(null);
  const [ready, setReady] = useState<string | null>(null);
  const [check, setCheck] = useState<{ kind: "idle" | "checking" | "latest" | "error"; text?: string }>({ kind: "idle" });
  useEffect(() => {
    // Read again whenever the window comes back: another workspace's window may have changed it.
    const read = () => {
      void api.app.autoUpdates().then(setState);
      void api.app.updateReady().then((v) => v && setReady(v));
    };
    read();
    window.addEventListener("focus", read);
    const off = api.on("update-ready", (v) => setReady(v));
    return () => {
      window.removeEventListener("focus", read);
      off();
    };
  }, []);
  const checkNow = async () => {
    setCheck({ kind: "checking" });
    const r = await api.app.checkForUpdates().catch(() => null);
    if (r?.ready) setReady(r.ready);
    setCheck(r?.ready ? { kind: "idle" } : r && !r.error ? { kind: "latest" } : { kind: "error", text: r?.error ?? "Couldn't check for updates." });
  };
  if (state && !state.available) return null;
  const detail = ready ? `Version ${ready} is ready.` : check.kind === "checking" ? "Checking…" : check.kind === "latest" ? "You have the latest version." : check.kind === "error" ? check.text : undefined;
  return (
    <>
      <Row label="Update automatically" detail={state?.on === false ? "Pigeon stays on this version until you check for updates." : "New versions download in the background and load when Pigeon restarts."}>
        {state && <Toggle label="Update automatically" checked={state.on} onChange={(v) => void api.app.setAutoUpdates(v).then(setState)} />}
      </Row>
      <div className="s-live" aria-live="polite" style={{ display: "contents" }}>
        <Row label="Check for updates" detail={detail}>
          {ready ? (
            <button type="button" className="btn btn-primary btn-small" onClick={() => void api.app.restart()}>
              Restart
            </button>
          ) : (
            <button type="button" className="btn btn-secondary btn-small" disabled={check.kind === "checking"} onClick={() => void checkNow()}>
              Check now
            </button>
          )}
        </Row>
      </div>
    </>
  );
}

function Row({ label, detail, children }: { label: string; detail?: string; children?: ReactNode }) {
  return (
    <div className="s-row">
      <div className="s-text">
        <div className="s-label">{label}</div>
        {detail && <div className="s-detail">{detail}</div>}
      </div>
      {children}
    </div>
  );
}

function Value({ children, chevron = "right", title, keep }: { children: ReactNode; chevron?: "right" | "down" | null; title?: string; keep?: boolean }) {
  return (
    <span className={`s-value${keep ? " keep" : ""}`} title={title}>
      <span>{children}</span>
      {chevron && <Icon name={chevron === "right" ? "chevron-right" : "chevron-down"} size={12} />}
    </span>
  );
}

/** A row that opens to explain itself: the chevron turns down while it is open. */
function Disclosure({ label, value, detail, children }: { label: string; value: ReactNode; detail?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="s-row s-link" aria-expanded={open} onClick={() => setOpen(!open)}>
        <div className="s-text">
          <div className="s-label">{label}</div>
          {detail && <div className="s-detail">{detail}</div>}
        </div>
        <Value chevron={open ? "down" : "right"}>{value}</Value>
      </button>
      {open && <div className="s-row s-more">{children}</div>}
    </>
  );
}

/** "you/work-conversations" or a local path -> "work-conversations". */
const repoName = (repo: string | null) => (repo ? repo.split(/[\\/]/).filter(Boolean).pop()!.replace(/\.git$/, "") : null);

function MachineName({ name }: { name: string }) {
  return (
    <Disclosure label="Name" value={name}>
      <div className="s-text">
        <div className="s-detail">Set when sync was installed on this {pcWord()}. Every PC labels its conversations and its sync status with this name, so it stays the same once chosen.</div>
      </div>
    </Disclosure>
  );
}

/** What can't go to Codex (Figma C7): servers it can't start, claude.ai connectors and hooks. */
function ClaudeOnly() {
  const [list, setList] = useState<{ name: string; why: string }[] | null>(null);
  useEffect(() => void api.codex.claudeOnly().then(setList, () => setList([])), []);
  const names = list?.map((s) => s.name) ?? [];
  return (
    <Disclosure
      label="Claude only"
      value={list ? names.length : "…"}
      detail={names.length ? `${names.slice(0, 3).join(", ")}${names.length > 3 ? " and more" : ""}, claude.ai connectors and hooks can't be passed to Codex.` : "claude.ai connectors and hooks can't be passed to Codex."}
    >
      <div className="s-text">
        {list?.map((s) => (
          <div key={s.name} className="s-detail">
            {s.name}: it {s.why}.
          </div>
        ))}
        <div className="s-detail">Connectors you added on claude.ai, and Claude Code's hooks, work in Claude's turns only.</div>
      </div>
    </Disclosure>
  );
}

/**
 * Settings > Accounts (Figma: "Codex (for review)" C1): each workspace's sign-ins, then what is
 * installed on this PC. Signing in uses the same sheet as the workspace switcher.
 */
function Accounts({ info, settings, set, only, part }: { info: AppInfo; settings: Settings; set: (patch: Partial<Settings>) => void; only?: string; part: "accounts" | "installed" }) {
  const [list, setList] = useState<WorkspaceInfo[] | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  // Codex and its ChatGPT sign-in, for the workspace this copy of the app is in.
  const [codex, setCodex] = useState<CodexAccount | null>(null);
  const [codexBusy, setCodexBusy] = useState<"signin" | "signout" | "install" | null>(null);
  const [codexError, setCodexError] = useState<string | null>(null);
  const [confirmInstall, setConfirmInstall] = useState(false);
  // ChatGPT's Sign out asks first too: Codex's own app and terminal on this PC share the sign-in.
  const [confirmChatGpt, setConfirmChatGpt] = useState(false);
  useEffect(() => {
    // Only the newest answer counts: one asked before a sign-out may arrive after it.
    let asked = 0;
    const load = () => {
      const n = ++asked;
      void api.workspace.list().then((r) => {
        if (n !== asked) return;
        setList(r.workspaces.filter((w) => w.setUp && !w.disconnected && (!only || w.id === only)));
        setCurrent(r.current);
      });
    };
    load();
    return api.on("workspaces-changed", load);
  }, []);
  useEffect(() => {
    let asked = 0;
    const load = () => {
      const n = ++asked;
      void api.codex.account().then((a) => n === asked && setCodex(a));
    };
    load();
    return api.on("codex-account", (r) => {
      setCodexBusy(null);
      if (!r.ok && r.err) setCodexError(r.err);
      load();
    });
  }, []);
  const codexAction = async (what: "signin" | "signout" | "install") => {
    setCodexError(null);
    setConfirmInstall(false);
    setConfirmChatGpt(false);
    setCodexBusy(what);
    const r = what === "signin" ? await api.codex.signIn() : what === "signout" ? await api.codex.signOut() : await api.codex.install();
    // A sign-in finishes in the browser ("codex-account" says when); the others are done now.
    if (what !== "signin" || !r.ok) setCodexBusy(null);
    if (!r.ok) setCodexError(r.err ?? "That didn't work");
    void api.codex.account().then(setCodex);
  };
  // Sign out asks first, in the row itself: what it stops, then Cancel or Sign out.
  const [confirming, setConfirming] = useState<{ id: string; running: number } | null>(null);
  const askSignOut = async (w: WorkspaceInfo) => {
    setError(null);
    const r = await api.workspace.signOut(w.id);
    if (r.err) return setError({ id: w.id, text: r.err });
    setConfirming({ id: w.id, running: r.running ?? 0 });
  };
  const signOut = async (w: WorkspaceInfo) => {
    setConfirming(null);
    setBusy(w.id);
    const r = await api.workspace.signOut(w.id, true);
    setBusy(null);
    if (!r.ok) setError({ id: w.id, text: r.err ?? "Couldn't sign out" });
  };
  const warning = (w: WorkspaceInfo, running: number) => {
    const stop = running ? ` ${plural(running, "chat")} running here stop now.` : "";
    // The first workspace uses this PC's own Claude Code login, which the terminal shares.
    const shared = w.id === "main" ? ` This also signs Claude Code out in the terminal on this ${pcWord()}.` : "";
    return `Chats in ${w.name} can't use Claude until you sign in again.${stop}${shared}`;
  };
  if (part === "installed")
    return (
      <Group title={`Installed on this ${pcWord()}`}>
        <Row label="Claude Code" detail={info.claude.path ?? "Install it with npm install -g @anthropic-ai/claude-code"}>
          <Value chevron={null} keep>
            {info.claude.found ? `Version ${info.claude.version ?? "?"}` : "Not found"}
          </Value>
        </Row>
        <CodexInstalled />
        <AgyInstalled />
      </Group>
    );
  return (
    <>
      <p className="s-intro">Each workspace signs in to its own accounts. Claude, Codex and Antigravity all run on your own plans, so nothing is billed per message.</p>
      {(list ?? []).map((w) => {
        const asking = confirming?.id === w.id ? confirming : null;
        return (
          <Group key={w.id}>
            {codex?.installed && (
              <div className="s-row">
                <Icon name="logo-openai" size={20} className="s-logo logo-openai" />
                <div className="s-text">
                  <div className="s-label">{confirmChatGpt && w.id === current ? "Sign out of ChatGPT?" : "ChatGPT"}</div>
                  <div className={`s-detail${confirmChatGpt && w.id === current ? " s-warn" : ""}`} role={confirmChatGpt && w.id === current ? "alert" : undefined}>
                    {confirmChatGpt && w.id === current
                      ? `Chats in ${w.name} can't use OpenAI's models until you sign in again.${w.id === "main" ? ` This also signs out Codex's own app and terminal on this ${pcWord()}.` : ""}`
                      : w.id !== current
                      ? `Open ${w.name} to sign in to ChatGPT there.`
                      : codexError
                        ? codexError
                        : codexBusy === "signin"
                          ? "Finish signing in in your browser…"
                          : codex.signedIn
                            ? [codex.email, codex.plan && `${codex.plan.charAt(0).toUpperCase()}${codex.plan.slice(1)} plan`].filter(Boolean).join(" · ") || "Signed in"
                            : "Not signed in. OpenAI models stay greyed out in this workspace."}
                  </div>
                </div>
                {w.id === current &&
                  (codexBusy === "signin" ? (
                    <Button kind="plain" onClick={() => setCodexBusy(null)}>
                      Cancel
                    </Button>
                  ) : codex.signedIn && confirmChatGpt ? (
                    <>
                      <Button kind="plain" autoFocus onClick={() => setConfirmChatGpt(false)} onKeyDown={(e) => e.key === "Escape" && setConfirmChatGpt(false)}>
                        Cancel
                      </Button>
                      <Button kind="danger" onClick={() => void codexAction("signout")} onKeyDown={(e) => e.key === "Escape" && setConfirmChatGpt(false)}>
                        Sign out
                      </Button>
                    </>
                  ) : codex.signedIn ? (
                    <Button kind="plain" disabled={codexBusy === "signout"} onClick={() => setConfirmChatGpt(true)}>
                      {codexBusy === "signout" ? "Signing out…" : "Sign out"}
                    </Button>
                  ) : (
                    <Button kind="primary" onClick={() => void codexAction("signin")}>
                      Sign in…
                    </Button>
                  ))}
              </div>
            )}
            <div className="s-row">
              <Icon name="logo-claude" size={20} className="s-logo logo-claude" />
              <div className="s-text">
                <div className="s-label">{asking ? "Sign out of Claude?" : "Claude"}</div>
                <div className={`s-detail${asking ? " s-warn" : ""}`} role={asking ? "alert" : undefined}>
                  {asking ? warning(w, asking.running) : error?.id === w.id ? error.text : w.signedIn ? (w.account ?? "Signed in") : "Not signed in. Chats in this workspace can't use Claude until you sign in."}
                </div>
              </div>
              {asking ? (
                <>
                  <Button kind="plain" autoFocus onClick={() => setConfirming(null)} onKeyDown={(e) => e.key === "Escape" && setConfirming(null)}>
                    Cancel
                  </Button>
                  <Button kind="danger" onClick={() => void signOut(w)} onKeyDown={(e) => e.key === "Escape" && setConfirming(null)}>
                    Sign out
                  </Button>
                </>
              ) : w.signedIn ? (
                <Button kind="plain" disabled={busy === w.id} onClick={() => void askSignOut(w)}>
                  {busy === w.id ? "Signing out…" : "Sign out"}
                </Button>
              ) : (
                <Button kind="primary" onClick={() => signInWorkspace({ id: w.id, name: w.name })}>
                  Sign in…
                </Button>
              )}
            </div>
            <GoogleRow here={w.id === current} />
          </Group>
        );
      })}
      <SignInSheet />
    </>
  );
}

/** Codex on this PC (About): its version, or Install, asking first. */
function CodexInstalled() {
  const [codex, setCodex] = useState<CodexAccount | null>(null);
  const [codexBusy, setCodexBusy] = useState<"install" | null>(null);
  const [confirmInstall, setConfirmInstall] = useState(false);
  const [codexError, setCodexError] = useState<string | null>(null);
  useEffect(() => {
    const load = () => void api.codex.account().then(setCodex);
    load();
    return api.on("codex-account", load);
  }, []);
  const codexAction = async (_what: "install") => {
    setCodexError(null);
    setConfirmInstall(false);
    setCodexBusy("install");
    const r = await api.codex.install();
    setCodexBusy(null);
    if (!r.ok) setCodexError(r.err ?? "That didn't work");
    void api.codex.account().then(setCodex);
  };
  return (
    <>
        <div className="s-row">
          <div className="s-text">
            <div className="s-label">{confirmInstall ? "Install Codex?" : "Codex"}</div>
            <div className="s-detail">
              {confirmInstall
                ? "OpenAI's coding agent, for OpenAI's models: a download of about 470 MB from OpenAI (npm) that takes a minute or two. Then you sign in with your ChatGPT account."
                : codexError
                  ? codexError
                  : codexBusy === "install"
                  ? "Installing Codex from OpenAI…"
                  : codex?.installed
                    ? (codex.path ?? "On this PC")
                    : "Not installed. Install it to use OpenAI's models."}
            </div>
          </div>
          {confirmInstall ? (
            <>
              <Button kind="plain" autoFocus onClick={() => setConfirmInstall(false)}>
                Cancel
              </Button>
              <Button kind="primary" onClick={() => void codexAction("install")}>
                Install
              </Button>
            </>
          ) : codex?.installed ? (
            <Value chevron={null} keep>
              {`Version ${codex.version ?? "?"}`}
            </Value>
          ) : (
            <Button kind="secondary" disabled={codexBusy === "install" || !codex} onClick={() => setConfirmInstall(true)}>
              {codexBusy === "install" ? "Installing…" : "Install Codex…"}
            </Button>
          )}
        </div>
    </>
  );
}

/**
 * Google (Antigravity) in Settings > Accounts (Figma "Antigravity (for review)" G1). One Google
 * sign-in serves this PC (Antigravity keeps it for every workspace); it is made in `agy` itself,
 * in a terminal window it opens, and the row follows it from there.
 */
function GoogleRow({ here }: { here: boolean }) {
  const [account, setAccount] = useState<AgyAccount | null>(null);
  const [busy, setBusy] = useState<"signin" | "signout" | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let asked = 0;
    const load = () => {
      const n = ++asked;
      void api.agy.account().then((a) => n === asked && setAccount(a));
    };
    load();
    return api.on("agy-account", (r) => {
      setBusy(null);
      if (!r.ok && r.err) setErr(r.err);
      load();
    });
  }, []);
  if (!account?.installed) return null;
  const act = async (what: "signin" | "signout") => {
    setErr(null);
    setConfirm(false);
    setBusy(what);
    const r = what === "signin" ? await api.agy.signIn() : await api.agy.signOut();
    // The sign-in finishes in Antigravity's own window ("agy-account" says when).
    if (what !== "signin" || !r.ok) setBusy(null);
    if (!r.ok) setErr(r.err ?? "That didn't work");
    void api.agy.account().then(setAccount);
  };
  return (
    <div className="s-row">
      <Icon name="logo-gemini" size={20} className="s-logo logo-gemini" />
      <div className="s-text">
        <div className="s-label">{confirm ? "Sign out of Google?" : "Google"}</div>
        <div className={`s-detail${confirm ? " s-warn" : ""}`} role={confirm ? "alert" : undefined}>
          {confirm
            ? `Chats can't use Gemini until you sign in again. This also signs Antigravity out on this ${pcWord()}, in every workspace and in the terminal.`
            : err
              ? err
              : busy === "signin"
                ? "Finish signing in in Antigravity's window…"
                : account.signedIn
                  ? (account.email ?? "Signed in")
                  : "Not signed in. Sign in to use Gemini models."}
        </div>
      </div>
      {here &&
        (busy === "signin" ? (
          <Button kind="plain" onClick={() => (setBusy(null), void api.agy.signInCancel())}>
            Cancel
          </Button>
        ) : account.signedIn && confirm ? (
          <>
            <Button kind="plain" autoFocus onClick={() => setConfirm(false)} onKeyDown={(e) => e.key === "Escape" && setConfirm(false)}>
              Cancel
            </Button>
            <Button kind="danger" onClick={() => void act("signout")} onKeyDown={(e) => e.key === "Escape" && setConfirm(false)}>
              Sign out
            </Button>
          </>
        ) : account.signedIn ? (
          <Button kind="plain" disabled={busy === "signout"} onClick={() => setConfirm(true)}>
            {busy === "signout" ? "Signing out…" : "Sign out"}
          </Button>
        ) : (
          <Button kind="primary" onClick={() => void act("signin")}>
            Sign in…
          </Button>
        ))}
    </div>
  );
}

/** Antigravity on this PC (Installed on this PC): its version, or Install, asking first. */
function AgyInstalled() {
  const [account, setAccount] = useState<AgyAccount | null>(null);
  const [installing, setInstalling] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const load = () => void api.agy.account().then(setAccount);
    load();
    return api.on("agy-account", load);
  }, []);
  const install = async () => {
    setErr(null);
    setConfirm(false);
    setInstalling(true);
    const r = await api.agy.install();
    setInstalling(false);
    if (!r.ok) setErr(r.err ?? "That didn't work");
    void api.agy.account().then(setAccount);
  };
  return (
    <div className="s-row">
      <div className="s-text">
        <div className="s-label">{confirm ? "Install Antigravity?" : "Antigravity CLI"}</div>
        <div className="s-detail">
          {confirm
            ? "Google's coding agent, for Gemini models: Google's installer downloads it (it checks the download before placing it). Then you sign in with your Google account."
            : err
              ? err
              : installing
                ? "Installing Antigravity from Google…"
                : account?.installed
                  ? "Google's coding agent, for Gemini models."
                  : "Not installed. Install it to use Gemini models."}
        </div>
      </div>
      {confirm ? (
        <>
          <Button kind="plain" autoFocus onClick={() => setConfirm(false)}>
            Cancel
          </Button>
          <Button kind="primary" onClick={() => void install()}>
            Install
          </Button>
        </>
      ) : account?.installed ? (
        <Value chevron={null} keep>
          {`Version ${account.version ?? "?"}`}
        </Value>
      ) : (
        <Button kind="secondary" disabled={installing || !account} onClick={() => setConfirm(true)}>
          {installing ? "Installing…" : "Install Antigravity…"}
        </Button>
      )}
    </div>
  );
}

/** When a saved sign-in was last used (or saved), as the Passwords list shows it. */
function when(iso: string): string {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days < 1 && new Date().getDate() === d.getDate()) return "Today";
  if (days < 2) return "Yesterday";
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** when() inside a sentence: "today", "yesterday", or the date as it is ("6 Dec"). */
const inSentence = (w: string) => (w === "Today" || w === "Yesterday" ? w.toLowerCase() : w);

const errorText = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, "");
const minutes = (ms: number) => `${Math.max(0, Math.floor(ms / 60000))}:${String(Math.max(0, Math.floor((ms % 60000) / 1000))).padStart(2, "0")}`;

/** This PC waits to be let in (Figma B13): a code shows once a PC with the passwords answers; you check it there and say so here. */
function JoinCard({ workspace, status, setStatus }: { workspace: WorkspaceInfo; status: PasswordSyncStatus; setStatus: (s: PasswordSyncStatus) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const statusLine = useRef<HTMLDivElement>(null);
  const join = status.join ?? null;
  const ask = () => void api.browser.passwordJoin(workspace.id).then((s) => (setStatus(s), setError(null)), (e) => setError(errorText(e)));
  useEffect(() => {
    ask();
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [workspace.id]);
  // An old request is made again (a new code); the other PC answers that one.
  const expired = !!join && now > join.expires;
  useEffect(() => {
    if (expired) ask();
  }, [expired]);
  const others = status.pcs.length ? status.pcs.join(" or ") : "another PC";
  const confirm = () => {
    if (!join?.code) return;
    setBusy(true);
    setError(null);
    void api.browser
      .passwordJoinConfirm(workspace.id, join.code)
      .then(setStatus, (e) => setError(errorText(e)))
      .finally(() => {
        setBusy(false);
        // The button goes: the keyboard stays on the card.
        statusLine.current?.focus();
      });
  };
  const stage = !join?.code ? "waiting" : join.confirmed ? "confirmed" : "check";
  return (
    <Group title="This PC doesn't have this workspace's passwords yet">
      <div className="s-row s-pairing">
        <div className="s-text">
          <div className="s-label s-wrap">
            {stage === "waiting"
              ? `On a PC that has them (${others}), open Settings > PCs & security with ${workspace.name} chosen. Four words then show on both PCs.`
              : stage === "check"
                ? `Check that ${join!.answeredBy ?? "the other PC"} shows this same code, then say so here and approve it there.`
                : `Now approve this PC on ${join!.answeredBy ?? "the other PC"}. The passwords arrive a few seconds after.`}
          </div>
          <div className="s-code" aria-label={join?.code ? `Code: ${join.code}` : "No code yet"}>{join?.code ?? "··· ··· ··· ···"}</div>
          <div className="s-detail" role="status" ref={statusLine} tabIndex={-1}>
            {error ??
              (stage === "waiting"
                ? `Waiting for ${others}…`
                : stage === "check"
                  ? `The code is ${join!.code}. Not the same there? Don't approve it: someone else may be asking.`
                  : "Waiting for the approval…")}
          </div>
          {join && <div className="s-detail">{`This request ends in ${minutes(join.expires - now)}; a new one starts then.`}</div>}
          {stage === "check" && (
            <div className="s-actions-row">
              <Button kind="primary" disabled={busy} onClick={confirm}>It shows the same code</Button>
            </div>
          )}
          {status.waiting > 0 && <div className="s-detail">{`${status.waiting} password${status.waiting === 1 ? "" : "s"} saved here will be added to the others once this PC is let in.`}</div>}
        </div>
      </div>
    </Group>
  );
}

/** A PC asks for the passwords (Figma B14): this PC answers it, then both show a code; approve only if they match. */
function RequestCard({ workspace, request, onDone }: { workspace: WorkspaceInfo; request: PasswordSyncStatus["requests"][number]; onDone: (s: PasswordSyncStatus) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = (f: () => Promise<PasswordSyncStatus>) => {
    setBusy(true);
    setError(null);
    void f()
      .then(onDone, (e) => setError(errorText(e)))
      .finally(() => {
        setBusy(false);
        statusLine.current?.focus();
      });
  };
  // This PC answers only when you say (then both PCs show a code): each answer is a chance at the
  // code for whoever made the request, so none is given away without you.
  const needsAnswer = !request.answered && !request.answeredElsewhere;
  const [asked, setAsked] = useState(false);
  const answer = () => {
    setAsked(true);
    act(() => api.browser.passwordAnswer(workspace.id, request.pcId));
  };
  const statusLine = useRef<HTMLDivElement>(null);
  return (
    <Group title={`${request.name} wants this workspace's passwords`}>
      <div className="s-row s-pairing">
        <div className="s-text">
          <div className="s-label s-wrap">
            {request.answeredElsewhere
              ? `Another of your PCs is answering ${request.name}. Approve it there, or send it away if it isn't yours.`
              : `Approve only if ${request.name} shows this same code. It then gets every password saved in ${workspace.name}, sent encrypted, so GitHub can't read them.`}
          </div>
          {!request.answeredElsewhere && (
            <div className="s-code" aria-label={request.code ? `Code: ${request.code}` : "No code yet"}>{request.code ?? "··· ··· ··· ···"}</div>
          )}
          {!request.answeredElsewhere && (
            <div className="s-detail" role="status" ref={statusLine} tabIndex={-1}>
              {request.code
                ? `The code is ${request.code}.`
                : needsAnswer && !busy
                  ? asked
                    ? `${request.name} asked again with a new request. Show a code only if that PC is yours and in front of you.`
                    : `Show a code only if ${request.name} is yours and in front of you.`
                  : `Waiting for ${request.name} to show its code…`}
            </div>
          )}
          {error && <div className="s-detail" role="alert">{error}</div>}
          <div className="s-actions-row">
            <Button disabled={busy} onClick={() => act(() => api.browser.passwordDecline(workspace.id, request.pcId))}>Not me</Button>
            {needsAnswer && (
              <Button kind="primary" disabled={busy} onClick={answer}>
                Show the code
              </Button>
            )}
            {!request.answeredElsewhere && !needsAnswer && (
              <Button kind="primary" disabled={busy || !request.code} onClick={() => request.code && act(() => api.browser.passwordApprove(workspace.id, request.pcId, request.code!))}>{`Approve ${request.name}`}</Button>
            )}
          </div>
        </div>
      </div>
    </Group>
  );
}

/** The recovery phrase, shown once (Figma B15): kept only once you say you've written it down. */
function RecoveryNew({ workspace, back }: { workspace: WorkspaceInfo; back: (status?: PasswordSyncStatus) => void }) {
  const [words, setWords] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
    void api.browser.passwordRecoveryNew(workspace.id).then(setWords, (e) => setError(errorText(e)));
  }, [workspace.id]);
  const later = () => void api.browser.passwordRecoveryCancel(workspace.id).then(() => back());
  return (
    <>
      <div className="s-browser-heading">
        <Button kind="plain" icon="chevron-left" aria-label="Back to passwords" onClick={later} />
        <h2 ref={heading} tabIndex={-1}>{`${workspace.name}  ·  Recovery phrase`}</h2>
      </div>
      <Group title="Write these 12 words down">
        <div className="s-row s-pairing">
          <div className="s-text">
            <div className="s-label s-wrap">A new PC can use them to get this workspace's passwords when none of your other PCs is on. Anyone who has them can too, so keep them somewhere safe and off this PC.</div>
            {error && <div className="s-detail" role="alert">{error}</div>}
            {words && (
              <ol className="s-words" aria-label="Recovery phrase">
                {words.map((w, i) => (
                  <li key={i}>
                    <span className="n">{i + 1}</span>
                    <span>{w}</span>
                  </li>
                ))}
              </ol>
            )}
            <div className="s-detail">They're shown once. You can make a new phrase later; the old one then stops working.</div>
            <div className="s-actions-row">
              <Button onClick={later}>Later</Button>
              <Button kind="primary" disabled={!words} onClick={() => void api.browser.passwordRecoveryConfirm(workspace.id).then((s) => back(s), (e) => setError(errorText(e)))}>
                I've written them down
              </Button>
            </div>
          </div>
        </div>
      </Group>
    </>
  );
}

/** A new PC types the phrase in (Figma B16). */
function RecoveryUse({ workspace, back }: { workspace: WorkspaceInfo; back: (status?: PasswordSyncStatus) => void }) {
  const [words, setWords] = useState<string[]>(Array(12).fill(""));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  useEffect(() => boxes.current[0]?.focus(), []);
  const set = (i: number, text: string) => {
    const parts = text.trim().toLowerCase().replace(/[0-9.,;:()\-_]+/g, " ").split(/\s+/).filter(Boolean);
    // A paste of the whole phrase fills every box (from the first, whichever box it went into).
    if (parts.length > 1) {
      const next = [...words];
      const from = parts.length >= 12 ? 0 : i;
      parts.slice(0, 12 - from).forEach((p, k) => (next[from + k] = p));
      setWords(next);
      boxes.current[Math.min(11, (parts.length >= 12 ? 0 : i) + parts.length)]?.focus();
      return;
    }
    const next = [...words];
    next[i] = text.trim().toLowerCase();
    setWords(next);
  };
  const ready = words.every((w) => w);
  return (
    <>
      <div className="s-browser-heading">
        <Button kind="plain" icon="chevron-left" aria-label="Back to passwords" onClick={() => back()} />
        <h2 tabIndex={-1}>{`${workspace.name}  ·  Use recovery phrase`}</h2>
      </div>
      <Group title="Type your 12 words, in order">
        <form
          className="s-row s-pairing"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ready || busy) return;
            setBusy(true);
            setError(null);
            void api.browser.passwordRecoveryUse(workspace.id, words.join(" ")).then((s) => back(s), (err) => setError(errorText(err))).finally(() => setBusy(false));
          }}
        >
          <div className="s-text">
            <ol className="s-words s-words-input">
              {words.map((w, i) => (
                <li key={i}>
                  <span className="n">{i + 1}</span>
                  <input ref={(el) => {
                      boxes.current[i] = el;
                    }} aria-label={`Word ${i + 1}`} value={w} autoComplete="off" spellCheck={false} onChange={(e) => set(i, e.target.value)} />
                </li>
              ))}
            </ol>
            <div className="s-detail">The words can be typed or pasted in one go. Five wrong tries in a row pause this for an hour.</div>
            {error && <div className="s-detail" role="alert">{error}</div>}
            <div className="s-actions-row">
              <Button type="button" onClick={() => back()}>Approve from another PC instead</Button>
              <Button type="submit" kind="primary" disabled={!ready || busy}>Unlock</Button>
            </div>
          </div>
        </form>
      </Group>
    </>
  );
}

/** Google accounts in this workspace's built-in browser (Figma B5b): you sign in on Google's own page there. */
function GoogleAccounts({ workspace }: { workspace: WorkspaceInfo }) {
  const [list, setList] = useState<{ accounts: { email: string; name: string }[]; error?: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = () => void api.browser.googleAccounts(workspace.id).then(setList, (e) => setList({ accounts: [], error: errorText(e) }));
  useEffect(() => {
    load();
    // Back from signing in, in the main window: the list catches up (Google asked at most once a minute).
    let last = Date.now();
    const again = () => {
      if (Date.now() - last < 60_000) return;
      last = Date.now();
      load();
    };
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [workspace.id]);
  const accounts = list?.accounts ?? [];
  return (
    <Group title="Google accounts">
      {accounts.map((a, i) => (
        <Row key={a.email} label={a.email} detail={`${a.name ? `${a.name}  ·  ` : ""}${i === 0 ? "used first" : "also signed in: pick it on Google's account chooser"}`} />
      ))}
      <button type="button" className="s-row s-link" onClick={() => void api.browser.googleAdd(workspace.id).then(() => setError(null), (e) => setError(errorText(e)))}>
        <div className="s-text">
          <div className="s-label">Add Google account…</div>
          <div className="s-detail">Sign in once on Google's own page in the built-in browser; sites offering Sign in with Google then need no password, for you and for models on sites you've allowed. The app never sees it.</div>
        </div>
        <Value>{""}</Value>
      </button>
      {accounts.length > 0 && (
        <Row label="Sign out of Google" detail={`Signs this workspace's browser out of ${accounts.length === 1 ? accounts[0].email : `all ${accounts.length} accounts`}: Google signs them out together. Other sites stay signed in.`}>
          {confirming ? (
            <>
              <Button kind="plain" onClick={() => setConfirming(false)}>Cancel</Button>
              <Button kind="danger" onClick={() => void api.browser.googleSignOut(workspace.id).then(() => (setConfirming(false), load()), (e) => (setConfirming(false), setError(errorText(e))))}>Sign out</Button>
            </>
          ) : (
            <Button kind="danger" onClick={() => setConfirming(true)}>Sign out…</Button>
          )}
        </Row>
      )}
      {(error || list?.error) && <div className="s-row s-detail" role="alert">{error ?? list?.error}</div>}
    </Group>
  );
}

/** Import (Figma B9a, B9b): you export the passwords from the other browser yourself, then choose that file here. */
const IMPORT_SOURCES = [
  { id: "chrome", label: "Google Chrome", how: "Settings > Autofill and passwords > Google Password Manager > Settings > Export passwords" },
  { id: "edge", label: "Microsoft Edge", how: "Settings > Passwords > ⋯ > Export passwords" },
  { id: "firefox", label: "Firefox", how: "Passwords (about:logins) > ⋯ > Export passwords" },
  { id: "other", label: "Another password manager", how: "1Password, Bitwarden or LastPass: its CSV export" },
] as const;

function ImportSheet({ workspace, signInDefault, close }: { workspace: WorkspaceInfo; signInDefault: boolean; close: (imported?: string) => void }) {
  const [source, setSource] = useState<(typeof IMPORT_SOURCES)[number]["id"]>("chrome");
  const [signIn, setSignIn] = useState(signInDefault);
  const [deleteFile, setDeleteFile] = useState(true);
  const [picked, setPicked] = useState<PasswordImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [picked]);
  const cancel = () => {
    void api.browser.importCancel(workspace.id);
    close();
  };
  // Tab stays inside the dialog (it's modal); Escape cancels.
  const box = useRef<HTMLDivElement>(null);
  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !box.current) return;
    const items = [...box.current.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), [tabindex='-1']")].filter((el) => el.tabIndex >= 0 || el === heading.current);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === heading.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && cancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy]);
  const choose = () => {
    setBusy(true);
    setError(null);
    void api.browser
      .importPick(workspace.id)
      .then((p) => p && setPicked(p), (e) => setError(errorText(e)))
      .finally(() => setBusy(false));
  };
  const count = picked ? picked.total - picked.already : 0;
  const name = picked?.fileName ?? "the file";
  const run = () => {
    if (!picked) return;
    setBusy(true);
    setError(null);
    void api.browser
      .importRun(workspace.id, picked.token, { signIn, deleteFile })
      .then(
        (r) =>
          close(
            `${plural(r.added, "password")} imported${r.skipped ? `, ${r.skipped} already saved` : ""}.` +
              (deleteFile ? (r.deleted ? ` ${name} is in the Recycle Bin: empty it to be rid of it for good.` : ` ${name} couldn't be deleted: delete it yourself.`) : ""),
          ),
        (e) => setError(errorText(e)),
      )
      .finally(() => setBusy(false));
  };
  const are = (n: number) => (n === 1 ? "is" : "are");
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && !busy && cancel()}>
      <div className="s-dialog" role="dialog" aria-modal="true" aria-labelledby="import-title" ref={box} onKeyDown={trap}>
        <h2 id="import-title" ref={heading} tabIndex={-1}>Import passwords</h2>
        {!picked ? (
          <>
            <p className="s-detail">{`Into the ${workspace.name} workspace. Browsers lock their saved passwords so only they can open them, so they come over as a file the browser exports for you.`}</p>
            <div className="s-import-sources" role="radiogroup" aria-label="Where from">
              {IMPORT_SOURCES.map((s) => (
                <label key={s.id} className="s-import-source">
                  <input type="radio" name="import-source" checked={source === s.id} onChange={() => setSource(s.id)} aria-describedby={source === s.id ? "import-how" : undefined} />
                  <span className="s-text">
                    <span className="s-label">{s.label}</span>
                    {/* The steps for the one picked: export there first. */}
                    {source === s.id && <span className="s-detail" id="import-how">{s.how}</span>}
                  </span>
                </label>
              ))}
            </div>
          </>
        ) : (
          <p className="s-detail">
            {`From ${picked.fileName} in ${picked.folder}: ${plural(picked.total, "password")}.`}
            {picked.already ? ` ${picked.already} ${are(picked.already)} for sites already saved here and ${are(picked.already)} skipped.` : ""}
            {picked.unreadable ? ` ${picked.unreadable} ${picked.unreadable === 1 ? "entry isn't a website sign-in" : "entries aren't website sign-ins"} and ${are(picked.unreadable)} left out.` : ""}
          </p>
        )}
        <div className="s-dialog-option">
          <div className="s-text">
            <div className="s-label">Sign in for models</div>
            <div className="s-detail">{`With any password saved in ${workspace.name}, after you confirm. Models never see them; the app fills them in.`}</div>
          </div>
          <Toggle label="Sign in for models" checked={signIn} disabled={busy} onChange={setSignIn} />
        </div>
        {picked && (
          <div className="s-dialog-option">
            <div className="s-text">
              <div className="s-label">{`Delete ${name} afterwards`}</div>
              <div className="s-detail">To the Recycle Bin: it holds every password unencrypted.</div>
            </div>
            <Toggle label={`Delete ${name} afterwards`} checked={deleteFile} disabled={busy} onChange={setDeleteFile} />
          </div>
        )}
        <p className="s-detail s-dialog-note">
          {picked
            ? "Encrypted with a key only your PCs have, then on your other PCs in this workspace (never in another workspace); GitHub only holds the scrambled file."
            : "Then choose that file here. It holds every password unencrypted, so the app offers to delete it once they're in. Sites already saved are skipped."}
        </p>
        {error && <p className="s-detail" role="alert">{error}</p>}
        <div className="s-actions-row">
          <Button kind="plain" disabled={busy} onClick={cancel}>Cancel</Button>
          {picked ? (
            <Button kind="primary" disabled={busy || count < 1} onClick={run}>{count < 1 ? "Nothing new to import" : `Import ${plural(count, "password")}`}</Button>
          ) : (
            <Button kind="primary" disabled={busy} onClick={choose}>Choose the file…</Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Settings > Passwords (Figma B8), or PCs & security (the PCs, letting one in, recovery, Windows Hello): one workspace's saved sign-ins. */
function PasswordSettings({ workspace, preferences, saving, save, part, goSecurity }: { workspace: WorkspaceInfo; preferences: BrowserPreferences; saving: boolean; save: (change: BrowserPreferenceChange) => Promise<boolean>; part: "passwords" | "security"; goSecurity?: () => void }) {
  const [data, setData] = useState<{ available: boolean; logins: SavedLoginInfo[]; lock?: "hello" | "os" | null; error?: string } | null>(null);
  const [search, setSearch] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [lockError, setLockError] = useState<string | null>(null);
  const [askOff, setAskOff] = useState<"helloOff" | "keyCopyOff" | null>(null);
  const confirmedOff = useRef(false);
  const [sync, setSync] = useState<PasswordSyncStatus | null>(null);
  const [republishing, setRepublishing] = useState(false);
  const [republishError, setRepublishError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState<string | null>(null);
  const importRow = useRef<HTMLButtonElement>(null);
  const [exporting, setExporting] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [view, setView] = useState<"main" | "recovery-new" | "recovery-use">("main");
  const heading = useRef<HTMLHeadingElement>(null);
  // Back from a recovery view, the keyboard returns to the page (never just for opening it).
  const returning = useRef(false);
  useEffect(() => {
    if (view === "main" && returning.current) heading.current?.focus();
    returning.current = view !== "main";
  }, [view]);
  const load = () => void api.browser.passwords(workspace.id).then(setData, () => setData({ available: true, logins: [], error: "The saved passwords couldn't be read." }));
  const refresh = () => void api.browser.passwordSync(workspace.id).then((s) => (setSync(s), load()), () => {});
  useEffect(() => {
    load();
    refresh();
  }, [workspace.id]);
  // While a PC asks to be let in (this one or another), look again every few seconds.
  const pairing = part === "security" && !!sync && !sync.elsewhere && (!!sync.requests.length || (!sync.joined && !sync.tampered));
  useEffect(() => {
    if (!pairing) return;
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [pairing, workspace.id]);
  const backFrom = (s?: PasswordSyncStatus) => {
    if (s) setSync(s);
    setView("main");
    load();
  };
  if (view === "recovery-new") return <RecoveryNew workspace={workspace} back={backFrom} />;
  if (view === "recovery-use") return <RecoveryUse workspace={workspace} back={backFrom} />;
  const shown = (data?.logins ?? []).filter((l) => !search.trim() || `${l.origin} ${l.username}`.toLowerCase().includes(search.trim().toLowerCase()));
  // An http site is marked: its password travels unencrypted, unlike the https one of the same name.
  const host = (origin: string) => (origin.startsWith("http://") ? `${origin.slice(7)} (not secure)` : origin.replace(/^https:\/\//, ""));
  const setHello = (value: boolean) => {
    // Turning it off is confirmed first (Figma W1).
    if (!value && !confirmedOff.current) return setAskOff("helloOff");
    confirmedOff.current = false;
    setLockError(null);
    void save({ setting: "helloFirst", value }).then((ok) => {
      if (!ok) setLockError(value ? "Windows Hello didn't confirm, so the passwords stay as they were." : "Windows Hello didn't confirm, so they stay locked by it.");
      load();
    });
  };
  return (
    <>
      <h2 className="sr-only" ref={heading} tabIndex={-1}>{`${workspace.name}: ${part === "security" ? "PCs & security" : "Passwords"}`}</h2>
      {part === "security" && (
        <>
      {sync?.elsewhere && <div className="s-detail">Open this workspace's window to let its PCs in or out.</div>}
      {sync?.tampered && (
        <Group title="These passwords aren't syncing">
          <Row label="Someone changed this workspace's password keys on GitHub" detail="Your PCs never made that change, so this PC ignores it and keeps its own passwords. Put this PC's keys back to carry on syncing. Only if you reset passwords on another PC yourself, reset them here instead and let this PC in again from that one.">
            <Button disabled={republishing} onClick={() => {
                setRepublishing(true);
                setRepublishError(null);
                void api.browser
                  .passwordRepublish(workspace.id)
                  .then(setSync, (e) => setRepublishError(errorText(e)))
                  .finally(() => setRepublishing(false));
              }}>
              Put this PC's keys back
            </Button>
          </Row>
          {republishError && <div className="s-detail" role="alert">{republishError}</div>}
        </Group>
      )}
      {sync && !sync.elsewhere && !sync.joined && (
        <>
          <JoinCard workspace={workspace} status={sync} setStatus={setSync} />
          {sync.recovery && (
            <Group>
              <button type="button" className="s-row s-link" onClick={() => setView("recovery-use")}>
                <div className="s-text">
                  <div className="s-label">Use the recovery phrase instead</div>
                  <div className="s-detail">When none of your other PCs is on.</div>
                </div>
                <Value>{""}</Value>
              </button>
            </Group>
          )}
        </>
      )}
      {sync?.joined && !sync.tampered && sync.requests.length > 1 && (
        <div className="s-detail" role="alert">Several PCs are asking for these passwords. Answer only the one in front of you, and send the others away.</div>
      )}
      {sync?.joined && !sync.tampered && sync.requests.map((q) => <RequestCard key={q.pcId} workspace={workspace} request={q} onDone={(s) => setSync(s)} />)}
        </>
      )}
      {part === "passwords" && (sync?.elsewhere || sync?.tampered) && (
        <button type="button" className="s-row s-link s-notice" onClick={goSecurity}>
          <div className="s-text">
            <div className="s-label">{sync.tampered ? "These passwords aren't syncing" : "These passwords sync from this workspace's own window"}</div>
            <div className="s-detail">{sync.tampered ? "Someone changed this workspace's password keys on GitHub. See PCs & security." : "Open its window to sync them with its other PCs."}</div>
          </div>
          <Value>{""}</Value>
        </button>
      )}
      {part === "passwords" && sync && !sync.elsewhere && !sync.joined && !sync.tampered && (
        <button type="button" className="s-row s-link s-notice" onClick={goSecurity}>
          <div className="s-text">
            <div className="s-label">{`This ${pcWord()} doesn't have this workspace's passwords yet`}</div>
            <div className="s-detail">Let it in under PCs & security. Until then, passwords saved here stay on this {pcWord()}.</div>
          </div>
          <Value>{""}</Value>
        </button>
      )}
      {part === "passwords" && (
      <Group>
        <Row label="Save passwords in the built-in browser" detail="Offered after you sign in. Encrypted, and on all your PCs in this workspace.">
          <Toggle label="Save passwords in the built-in browser" checked={preferences.savePasswords} disabled={saving} onChange={(value) => void save({ setting: "savePasswords", value })} />
        </Row>
        <Row label="Sign in for models" detail="After you confirm, the app fills a saved sign-in in for a model. They never see the password.">
          <Toggle label="Sign in for models" checked={preferences.signInForModels} disabled={saving} onChange={(value) => void save({ setting: "signInForModels", value })} />
        </Row>
      </Group>
      )}
      {part === "security" && sync?.joined && (
        <Group title="PCs with this workspace's passwords and keys">
          {(sync.pcs.length ? sync.pcs : [pcWord()]).map((pc) => (
            <Row key={pc} label={pc} />
          ))}
        </Group>
      )}
      {part === "security" && sync?.joined && (
        <Group>
          <Row label="Let another PC in" detail="On the other PC, open PCs & security and ask. It shows here; compare the four words on both, then approve." />
          <button type="button" className="s-row s-link" onClick={() => setView("recovery-new")}>
            <div className="s-text">
              <div className="s-label">Recovery phrase</div>
              <div className="s-detail">
                {sync.recovery && sync.recoveryOk === false
                  ? "The phrase on GitHub wasn't made by your PCs, so it lets nobody in. Make a new one."
                  : sync.recovery
                    ? "Lets a new PC in when none of these is on. Make a new one to replace it."
                    : "Not set. Lets a new PC in when none of these is on."}
              </div>
            </div>
            <Value>{sync.recovery ? `Set ${inSentence(when(sync.recovery))}` : "Set up"}</Value>
          </button>
          {sync.offline && <Row label="Not synced just now" detail="Can't reach this workspace's repository: the next sync tries again." />}
        </Group>
      )}
      {part === "security" && !isMac() && (
        <Group title="Windows Hello">
        {(
          <Row
            label="Ask before passwords are used"
            detail={
              data?.lock === "os"
                ? preferences.helloFirst
                  ? "Windows Hello wasn't available when they were first saved, so they're locked by Windows' encryption for your account: a program running as you (a model's command included) could open them. Turn this off and on again to lock them with Hello."
                  : "Saved passwords are locked by Windows' encryption for your account only: a program running as you (a model's command included) could open them. Turn this on to lock them with Windows Hello."
                : "Saved passwords open only with your PIN, fingerprint or face. The app always shows its own card naming the site first: a Windows Hello prompt that comes without it isn't the app's, so cancel it."
            }
          >
            <Toggle label="Ask before passwords are used" checked={preferences.helloFirst} disabled={saving} onChange={setHello} />
          </Row>
        )}
          <Row label="Ask before a key is copied" detail="Copying a key's value from API keys needs your PIN, fingerprint or face.">
            <Toggle label="Ask before a key is copied" checked={preferences.helloToCopyKeys} disabled={saving} onChange={(value) => (value ? void save({ setting: "helloToCopyKeys", value }) : setAskOff("keyCopyOff"))} />
          </Row>
        </Group>
      )}
      {askOff && (
        <ConfirmSheet
          c={CONFIRMS[askOff]}
          close={(off) => {
            const kind = askOff;
            setAskOff(null);
            if (!off) return;
            if (kind === "helloOff") {
              confirmedOff.current = true;
              setHello(false);
            } else void save({ setting: "helloToCopyKeys", value: false });
          }}
        />
      )}
      {part === "security" && lockError && <div className="s-detail" role="alert">{lockError}</div>}
      {part === "passwords" && (
        <>
      {data && !data.available && <div className="s-detail" role="alert">This {pcWord()} can't keep passwords encrypted right now, so none are saved.</div>}
      {data?.error && <div className="s-detail" role="alert">{data.error}</div>}
      <Group title={`Saved · ${data?.logins.length ?? 0}`}>
        <div className="s-row s-browser-site">
          <input aria-label="Search passwords" placeholder="Search passwords" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {shown.map((l) => (
          <Disclosure key={l.id} label={host(l.origin)} detail={l.username || "No username"} value={when(l.used ?? l.created)}>
            <div className="s-text">
              <div className="s-detail">{l.used ? `Last used to sign in ${inSentence(when(l.used))}.` : "Not used to sign in yet."} The password is never shown to models.</div>
            </div>
            {removing === l.id ? (
              <>
                <Button kind="plain" onClick={() => setRemoving(null)}>Keep it</Button>
                <Button kind="danger" aria-label={`Remove the saved password for ${host(l.origin)} for good`} onClick={() => void api.browser.forgetPassword(workspace.id, l.id).then(() => (setRemoving(null), load()))}>
                  Remove for good
                </Button>
              </>
            ) : (
              <Button kind="danger" aria-label={`Remove the saved password for ${host(l.origin)}`} onClick={() => setRemoving(l.id)}>
                Remove
              </Button>
            )}
          </Disclosure>
        ))}
        {data && !shown.length && <Row label={search.trim() ? "No saved password matches" : "No saved passwords yet"} detail={search.trim() ? undefined : "Sign in to a site in the built-in browser and the app offers to save it."} />}
      </Group>
      {data?.available !== false && (
        <Group title="Bring them over">
          <button type="button" className="s-row s-link" ref={importRow} onClick={() => (setImported(null), setImporting(true))}>
            <div className="s-text">
              <div className="s-label">Import passwords…</div>
              <div className="s-detail">From a file Chrome, Edge, Firefox, 1Password, Bitwarden or LastPass exports</div>
            </div>
            <Value>{""}</Value>
          </button>
          {(data?.logins.length ?? 0) > 0 && (
            <Row label="Export…" detail="A CSV file another browser can import. Anyone who opens it can read every password, so don't save it in a folder OneDrive or another service syncs.">
              {exporting ? (
                <>
                  <Button kind="plain" disabled={exportBusy} onClick={() => setExporting(false)}>Cancel</Button>
                  <Button
                    kind="danger"
                    disabled={exportBusy}
                    onClick={() => {
                      setExportBusy(true);
                      setExportError(null);
                      void api.browser
                        .exportPasswords(workspace.id)
                        .then(
                          (r) => {
                            setExporting(false);
                            if (r) setImported(`${plural(r.count, "password")} exported to ${r.fileName}.${r.damaged ? ` ${r.damaged} couldn't be opened and ${r.damaged === 1 ? "was" : "were"} left out.` : ""} Delete it once it's imported where you need it.`);
                          },
                          (e) => setExportError(errorText(e)),
                        )
                        .finally(() => setExportBusy(false));
                    }}
                  >
                    Export unencrypted
                  </Button>
                </>
              ) : (
                <Button onClick={() => setExporting(true)}>Export…</Button>
              )}
            </Row>
          )}
        </Group>
      )}
      {exportError && <div className="s-detail" role="alert">{exportError}</div>}
      {/* Mounted from the start, so the result is announced when it arrives. */}
      <div className="s-detail" role="status">{imported ?? ""}</div>
      {importing && (
        <ImportSheet
          workspace={workspace}
          signInDefault={preferences.signInForModels}
          close={(done) => {
            setImporting(false);
            requestAnimationFrame(() => importRow.current?.focus());
            if (done) {
              setImported(done);
              load();
              if (!sync?.elsewhere) refresh();
            }
          }}
        />
      )}
      {(data?.error || (data?.logins.length ?? 0) > 0) && (
        <Group>
          <Row label="Reset saved passwords" detail="Starts again with none saved in this workspace on this PC. A file this PC can't open is kept aside, not deleted.">
            {resetting ? (
              <>
                <Button kind="plain" onClick={() => setResetting(false)}>Cancel</Button>
                <Button kind="danger" onClick={() => void api.browser.resetPasswords(workspace.id).then(() => (setResetting(false), load()))}>Reset</Button>
              </>
            ) : (
              <Button kind="danger" onClick={() => setResetting(true)}>Reset…</Button>
            )}
          </Row>
        </Group>
      )}
        </>
      )}
    </>
  );
}

/** Turning on "Let models act on any site" (Figma A2): not recommended, so it asks first; the keyboard starts on Keep it off. */
/**
 * Bring over earlier chats (Settings > Chats), after setting up: the same choice adding a
 * workspace offers (Figma W2), for this workspace. Nothing is chosen until you choose it.
 */
function ImportChatsSheet({ workspace, close }: { workspace: WorkspaceInfo; close: (done?: string) => void }) {
  const [plan, setPlan] = useState<{ id: string; name: string; claude: ChatSource | null; codex: ChatSource | null } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [useClaude, setUseClaude] = useState(false);
  const [useCodex, setUseCodex] = useState(false);
  const [left, setLeft] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    void (async () => {
      const p = await api.workspace.importPlan(workspace.id);
      if (current) setPlan({ id: workspace.id, name: workspace.name, ...p });
    })().catch(() => current && setFailed("Earlier chats couldn't be looked for."));
    return () => {
      current = false;
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy]);
  const projects = (() => {
    const by = new Map<string, number>();
    for (const [on, src] of [[useClaude, plan?.claude], [useCodex, plan?.codex]] as const) if (on && src) for (const x of src.projects) by.set(x.folder, (by.get(x.folder) ?? 0) + x.chats);
    return [...by].map(([folder, chats]) => ({ folder, chats })).sort((a, b) => b.chats - a.chats);
  })();
  const count = projects.filter((x) => !left.has(x.folder)).reduce((n, x) => n + x.chats, 0);
  const run = () => {
    if (!plan || !count) return;
    setBusy(true);
    setFailed(null);
    const folders = left.size ? projects.filter((x) => !left.has(x.folder)).map((x) => x.folder) : null;
    void api.workspace
      .importChats(plan.id, { claude: useClaude, codex: useCodex, folders })
      .then((r) => {
        if (!r.ok) return setFailed(r.err ?? "They couldn't be brought over.");
        const n = (r.claude ?? 0) + (r.codex ?? 0);
        close((n ? `${plural(n, "chat")} brought over. They go up to ${plan.name}'s repository in the background.` : "Nothing new to bring over.") + (r.skipped ? ` ${r.skipped} couldn't be read and ${r.skipped === 1 ? "was" : "were"} left out.` : ""));
      }, (e) => setFailed(errorText(e)))
      .finally(() => setBusy(false));
  };
  const source = (label: string, src: ChatSource | null, on: boolean, set: (v: boolean) => void) =>
    src && (
      <div className="s-dialog-option">
        <div className="s-text">
          <div className="s-label">{label}</div>
          <div className="s-detail">{`${plural(src.chats, "chat")} in ${plural(src.projects.length, "project")}`}</div>
        </div>
        <Toggle label={label} checked={on} disabled={busy} onChange={set} />
      </div>
    );
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
      <div className="s-dialog" role="dialog" aria-modal="true" aria-labelledby="import-chats-title">
        <h2 id="import-chats-title">{plan ? `Bring earlier chats into ${plan.name}` : "Bring over earlier chats"}</h2>
        {!plan && !failed && <p className="s-detail" role="status">Looking for chats on this {pcWord()}…</p>}
        {plan && !plan.claude && !plan.codex && <p className="s-detail">{`There are no other chats on this ${pcWord()} to bring over.`}</p>}
        {plan && (plan.claude || plan.codex) && (
          <>
            <p className="s-detail">{`Chats you've had on this ${pcWord()} in Claude Code or Codex, copied into this workspace. The originals stay where they are.`}</p>
            {source("From Claude Code", plan.claude, useClaude, setUseClaude)}
            {source("From Codex", plan.codex, useCodex, setUseCodex)}
            {projects.length > 0 && (
              <ul className="ws-projects" aria-label="Projects to bring over">
                {projects.map((x) => (
                  <li key={x.folder}>
                    <label>
                      <input type="checkbox" checked={!left.has(x.folder)} disabled={busy} onChange={(e) => setLeft((l) => { const n = new Set(l); if (e.target.checked) n.delete(x.folder); else n.add(x.folder); return n; })} />
                      <span>{x.folder.split(/[\\/]/).filter(Boolean).pop() ?? x.folder}</span>
                      <span className="s-detail">{plural(x.chats, "chat")}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <p className="s-detail s-dialog-note">{`Everything in them comes too: what you pasted, and what the tools printed. They go up to ${plan.name}'s repository.`}</p>
          </>
        )}
        {failed && <p className="s-detail" role="alert">{failed}</p>}
        <div className="s-actions-row">
          <Button kind="plain" disabled={busy} onClick={() => close()}>Cancel</Button>
          {plan && (plan.claude || plan.codex) && (
            <Button kind="primary" disabled={busy || !count} onClick={run}>
              {busy ? "Bringing them over…" : !useClaude && !useCodex ? "Choose what to bring" : `Import ${plural(count, "chat")}`}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** What each not-recommended switch says before it turns on (Figma A2's warning, as a pop-up). */
/** The confirmations for risky settings (Figma "Browser like Chrome": B2, B3, W1, W3, W4). */
const CONFIRMS = {
  noRestrictions: {
    title: "Turn off every safeguard?",
    why: "Not recommended. With this on, models never ask you first, on any site, in any mode. Pages can carry instructions written for a model, hidden from you, and a model that reads one could act on them, signed in as you.",
    box: "Nothing asks first: paying, buying, deleting, sending, publishing, or signing in with a saved password.",
    agree: "I understand models can spend my money, delete things and send messages without asking me, and that this is my responsibility.",
    confirm: "Turn on",
    keep: "Keep it off",
    danger: true,
  },
  allowScripts: {
    title: "Let models run scripts?",
    why: "Not recommended. A script can do anything the page can, signed in as you: read what's on it, change it, and send it anywhere. The checks on clicks and typing don't see what a script does.",
    box: "On Auto, scripts run without asking. In Ask first and Accept edits, each one asks first and shows you all its code. Never on sign-in or payment pages.",
    agree: "I understand a script can read anything on a page and send it anywhere, signed in as me.",
    confirm: "Turn on",
    keep: "Keep it off",
    danger: true,
  },
  helloOff: {
    title: "Stop asking before passwords are used?",
    why: "Saved passwords would open without your PIN, fingerprint or face. Anything running as you on this PC, including the commands a model runs, could have them filled in on a site.",
    box: "Models still never see a password: the app fills it in. On disk they stay encrypted either way.",
    agree: "I understand anything running as me on this PC could use my saved passwords without asking me.",
    confirm: "Turn off",
    keep: "Keep asking",
    danger: true,
  },
  keyCopyOff: {
    title: "Copy keys without asking?",
    why: "A key's value could then be copied from API keys without your PIN, fingerprint or face. Chats get keys the same way either way.",
    confirm: "Turn off",
    keep: "Keep asking",
  },
} satisfies Record<string, Confirm>;

const keyToChats = (name: string): Confirm => ({
  title: `Give ${name} to chats?`,
  why: "Claude, Codex and the commands they run can read it, and a page or file written to trick a model could get it sent somewhere. Give chats only the keys they need.",
  confirm: "Give to chats",
  keep: "Cancel",
});

/** A workspace's browser preferences, and saving a change to them. */
function useBrowserPreferences(workspace: WorkspaceInfo) {
  const [preferences, setPreferences] = useState<BrowserPreferences | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void api.browser.preferences(workspace.id).then(
      (saved) => { if (current) setPreferences(saved); },
      () => { if (current) setError("Could not load browser settings."); },
    );
    return () => { current = false; };
  }, [workspace.id]);

  const save = async (change: BrowserPreferenceChange) => {
    setSaving(true);
    setError(null);
    try {
      setPreferences(await api.browser.configure(workspace.id, change));
      return true;
    } catch (exception) {
      setError((exception as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, ""));
      return false;
    } finally {
      setSaving(false);
    }
  };
  return { preferences, saving, error, save };
}

/** Passwords and PCs & security: the same workspace data, two pages. */
function PasswordsPage({ workspace, part, goSecurity }: { workspace: WorkspaceInfo; part: "passwords" | "security"; goSecurity?: () => void }) {
  const { preferences, saving, error, save } = useBrowserPreferences(workspace);
  if (!preferences) return error ? <div className="s-detail" role="alert">{error}</div> : <div className="s-detail" role="status">Loading</div>;
  return (
    <>
      {error && <div className="s-detail" role="alert">{error}</div>}
      <PasswordSettings workspace={workspace} preferences={preferences} saving={saving} save={save} part={part} goSecurity={goSecurity} />
    </>
  );
}

function WorkspaceBrowserSettings({ workspace }: { workspace: WorkspaceInfo }) {
  const { preferences, saving, error, save } = useBrowserPreferences(workspace);
  const [address, setAddress] = useState("");
  const [ask, setAsk] = useState<"noRestrictions" | "allowScripts" | null>(null);
  const advancedRows = useRef<HTMLDivElement>(null);
  const setSite = (access: "allow" | "block") => {
    const site = address.trim();
    void save({ site: site.includes("://") ? site : "https://" + site, access }).then((ok) => {
      if (ok) setAddress("");
    });
  };

  return (
    <>
      {error && <div className="s-detail" role="alert">{error}</div>}
      {preferences ? (
        <>
          <Group>
            <Row label="Let models use the built-in browser">
              <Toggle label="Let models use the built-in browser" checked={preferences.enabled} disabled={saving} onChange={(value) => void save({ setting: "enabled", value })} />
            </Row>
            <Row label="When a model starts browsing">
              <Segmented label="When a model starts browsing"
                value={preferences.showForModels ? "open" : "collapsed"}
                options={[{ value: "collapsed", label: "Stay collapsed" }, { value: "open", label: "Open beside chat" }]}
                onChange={(value) => { if (!saving) void save({ setting: "showForModels", value: value === "open" }); }} />
            </Row>
            <Row label="Claude in Chrome" detail="Available to new Claude chats in this workspace.">
              <Toggle label="Claude in Chrome" checked={preferences.chromeForClaude} disabled={saving} onChange={(value) => void save({ setting: "chromeForClaude", value })} />
            </Row>
          </Group>
          <GoogleAccounts workspace={workspace} />
          <Group title="How models act (follows the chat's mode)">
            <Row label="Ask first" detail="Asks before each click, typing, or page it opens.">
              <Value chevron={null}>Every action</Value>
            </Row>
            <Row label="Accept edits" detail="Shows its plan and sites first. Once you approve, it acts there without asking.">
              <Value chevron={null}>Once, with a plan</Value>
            </Row>
            <Row label="Auto" detail={preferences.noRestrictions ? "Acts on any site without asking. No restrictions is on, so it doesn't ask before paying, buying or deleting either." : "Acts on any site without asking. Still asks before paying, buying or deleting."}>
              <Value chevron={null}>Doesn't ask</Value>
            </Row>
          </Group>
          <Group title="Sites">
            {preferences.sites.map((site) => (
              <Row key={site.origin} label={site.origin} detail={site.access === "allow" ? "Allowed: never asks" : "Blocked: never opened"}>
                <Button kind="plain" disabled={saving} aria-label={`Remove ${site.origin}`} onClick={() => void save({ site: site.origin, access: null })}>Remove</Button>
              </Row>
            ))}
            {/* Enter chooses nothing: allowing or blocking a site is always a button you press. */}
            <form className="s-row s-browser-site" onSubmit={(event) => event.preventDefault()}>
              <input aria-label="Site address" placeholder="example.com" value={address} onChange={(event) => setAddress(event.target.value)} />
              <Button type="button" disabled={saving || !address.trim()} onClick={() => setSite("allow")}>Allow</Button>
              <Button type="button" disabled={saving || !address.trim()} onClick={() => setSite("block")}>Block</Button>
            </form>
          </Group>
          <div className="s-detail">Allowed: models act there without asking, in every mode. Blocked: never opened.</div>
          <Group title="Advanced">
            <div ref={advancedRows}>
              <Row label="No restrictions" detail="Never asks, not even before paying, buying or deleting. Not recommended.">
                <Toggle
                  label="No restrictions"
                  checked={preferences.noRestrictions}
                  disabled={saving}
                  onChange={(value) => (value ? setAsk("noRestrictions") : void save({ setting: "noRestrictions", value: false }))}
                />
              </Row>
              <Row label="Let models run scripts" detail="Not recommended. Asks you to confirm when you turn it on.">
                <Toggle
                  label="Let models run scripts"
                  checked={preferences.allowScripts}
                  disabled={saving}
                  onChange={(value) => (value ? setAsk("allowScripts") : void save({ setting: "allowScripts", value: false }))}
                />
              </Row>
            </div>
          </Group>
          {ask && (
            <ConfirmSheet
              c={CONFIRMS[ask]}
              close={(turnOn) => {
                const kind = ask;
                setAsk(null);
                if (turnOn) void save({ setting: kind, value: true });
                requestAnimationFrame(() => advancedRows.current?.querySelector<HTMLElement>(`[role=switch][aria-label="${kind === "allowScripts" ? "Let models run scripts" : "No restrictions"}"]`)?.focus());
              }}
            />
          )}
        </>
      ) : !error && <div className="s-detail" role="status">Loading browser settings</div>}
    </>
  );
}

const KEY_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

/** Add a key (Figma K2): a name, the value (never shown again), and whether chats get it. */
function AddKeySheet({ workspace, saved, close }: { workspace: WorkspaceInfo; saved: string[]; close: (saved?: string) => void }) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [chats, setChats] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  // Tab stays inside the dialog (it's modal); Escape cancels.
  const box = useRef<HTMLFormElement>(null);
  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !box.current) return;
    const items = [...box.current.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)")];
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy]);
  const trimmed = name.trim();
  const nameOk = KEY_NAME.test(trimmed);
  const replaces = saved.find((n) => n.toLowerCase() === trimmed.toLowerCase());
  const save = () => {
    if (!nameOk || !value.trim() || busy) return;
    setBusy(true);
    setError(null);
    void api.keys
      .save(workspace.id, { name: trimmed, value, chats })
      .then((k) => close(`${k.name} saved${k.chats ? ", for chats too" : ", for you only"}.`), (e) => setError(errorText(e)))
      .finally(() => setBusy(false));
  };
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
      <form className="s-dialog" role="dialog" aria-modal="true" aria-labelledby="key-title" ref={box} onKeyDown={trap} onSubmit={(e) => (e.preventDefault(), save())}>
        <h2 id="key-title">Add a key</h2>
        <p className="s-detail">{`Into ${workspace.name}. Encrypted the moment you save it.`}</p>
        <label className="s-field">
          <span className="s-label">Name</span>
          <input ref={field} value={name} spellCheck={false} autoComplete="off" placeholder="OPENAI_API_KEY" aria-describedby="key-name-how" aria-invalid={!!trimmed && !nameOk} onChange={(e) => setName(e.target.value)} />
          <span className="s-detail" id="key-name-how">
            {trimmed && !nameOk
              ? "Letters, digits and _ only, not starting with a digit."
              : replaces
                ? `${replaces} is saved already: this replaces its value.`
                : "The name chats see it by: letters, digits and _ (like OPENAI_API_KEY)."}
          </span>
        </label>
        <label className="s-field">
          <span className="s-label">Key</span>
          <input type="password" value={value} spellCheck={false} autoComplete="off" onChange={(e) => setValue(e.target.value)} />
        </label>
        <div className="s-dialog-option">
          <div className="s-text">
            <div className="s-label">Give it to chats</div>
            <div className="s-detail">For Claude, Codex and the commands and tools they run. Off: only you.</div>
          </div>
          <Toggle label="Give it to chats" checked={chats} disabled={busy} onChange={setChats} />
        </div>
        <p className="s-detail s-dialog-note">Then on your other PCs in this workspace (never another one). GitHub only holds the scrambled file.</p>
        {error && <p className="s-detail" role="alert">{error}</p>}
        <div className="s-actions-row">
          <Button type="button" kind="plain" disabled={busy} onClick={() => close()}>Cancel</Button>
          <Button type="submit" kind="primary" disabled={busy || !nameOk || !value.trim()}>Save key</Button>
        </div>
      </form>
    </div>
  );
}

/** Settings > API keys (Figma K1): the switch, every saved key, adding and importing. */
function KeySettings({ workspace, goSecurity }: { workspace: WorkspaceInfo; goSecurity: () => void }) {
  const [preferences, setPreferences] = useState<BrowserPreferences | null>(null);
  const [data, setData] = useState<Awaited<ReturnType<typeof api.keys.list>> | null>(null);
  const [sync, setSync] = useState<PasswordSyncStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [askChats, setAskChats] = useState<{ id: string; name: string } | null>(null);
  const addRow = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const load = () => void api.keys.list(workspace.id).then(setData, () => setData({ available: true, keys: [], error: "The saved keys couldn't be read." }));
  useEffect(() => {
    let current = true;
    void api.browser.preferences(workspace.id).then((p) => current && setPreferences(p), () => current && setError("Could not load the key settings."));
    void api.browser.passwordSync(workspace.id).then((s) => current && setSync(s), () => {});
    load();
    return () => {
      current = false;
    };
  }, [workspace.id]);
  const fail = (e: unknown) => setError(errorText(e));
  const set = (setting: "keysToChats" | "helloToCopyKeys", value: boolean) => {
    setSaving(true);
    setError(null);
    void api.browser
      .configure(workspace.id, { setting, value })
      .then(setPreferences, fail)
      .finally(() => setSaving(false));
  };
  const act = (run: () => Promise<unknown>, done?: string) => {
    setError(null);
    setSaid(null);
    void run().then(() => (done && setSaid(done), load()), fail);
  };
  const keys = data?.keys ?? [];
  const mode = (k: (typeof keys)[number]) => (k.chats ? "Chats and their tools" : preferences?.helloToCopyKeys && !isMac() ? "Only you: copy with Windows Hello" : "Only you");
  return (
    <>
      <h2 className="sr-only" ref={heading} tabIndex={-1}>{`${workspace.name}: API keys`}</h2>
      {sync?.elsewhere && <div className="s-detail">Open this workspace's window to sync its keys with its other PCs.</div>}
      {preferences && (
        <>
          <Group>
            <Row label="Give keys to chats" detail="As environment variables, for Claude, Codex and the commands and tools they run.">
              <Toggle label="Give keys to chats" checked={preferences.keysToChats} disabled={saving} onChange={(value) => set("keysToChats", value)} />
            </Row>
          </Group>
          <div className="s-detail">A model can read a key that chats get, by running a command, and what it prints goes into the chat and its repository. Keep keys it shouldn't use as Only you.</div>
        </>
      )}
      {error && <div className="s-detail" role="alert">{error}</div>}
      {data && !data.available && <div className="s-detail" role="alert">This {pcWord()} can't keep keys encrypted right now, so none are saved.</div>}
      {data?.error && <div className="s-detail" role="alert">{data.error}</div>}
      <Group title={`Saved · ${keys.length}`}>
        {keys.map((k) => (
          <Disclosure key={k.id} label={k.name} detail={`${k.hint}  ·  ${mode(k)}  ·  ${when(k.created)}`} value="">
            <div className="s-text">
              <div className="s-detail">
                {k.reserved
                  ? "The app, Claude Code or Codex needs this name as it is, so chats can't get it."
                  : k.chats
                    ? "Chats started from now on get it as an environment variable."
                    : "Chats don't get it. Copy it when you need it."}
              </div>
            </div>
            {removing === k.id ? (
              <>
                <Button kind="plain" autoFocus onClick={() => setRemoving(null)}>Keep it</Button>
                <Button kind="danger" aria-label={`Remove ${k.name} for good`} onClick={() => (setRemoving(null), addRow.current?.focus(), act(() => api.keys.remove(workspace.id, k.id), `${k.name} removed.`))}>
                  Remove for good
                </Button>
              </>
            ) : (
              <>
                <Button aria-label={`Copy ${k.name}`} onClick={() => act(() => api.keys.copy(workspace.id, k.id), `${k.name} copied. It leaves the clipboard in a minute (Windows clipboard history, if on, keeps its own copy).`)}>Copy</Button>
                <Segmented
                  label={`Who gets ${k.name}`}
                  value={k.chats ? "chats" : "you"}
                  options={[{ value: "you", label: "Only you" }, ...(k.reserved ? [] : [{ value: "chats", label: "Chats" }])]}
                  onChange={(v) => {
                    if ((v === "chats") === k.chats) return;
                    // Giving a key to chats is confirmed first (Figma W3).
                    if (v === "chats") return setAskChats({ id: k.id, name: k.name });
                    act(
                      () => api.keys.setChats(workspace.id, k.id, false),
                      `${k.name} is Only you from now on. Chats already open still have it, and models could read it while chats had it: replace it where you got it if that matters.`,
                    );
                  }}
                />
                <Button kind="danger" aria-label={`Remove ${k.name}`} onClick={() => setRemoving(k.id)}>Remove</Button>
              </>
            )}
          </Disclosure>
        ))}
        {data && !keys.length && <Row label="No keys saved yet" detail="Add an API key once, and every chat in this workspace can use it." />}
      </Group>
      {askChats && (
        <ConfirmSheet
          c={keyToChats(askChats.name)}
          close={(yes) => {
            const k = askChats;
            setAskChats(null);
            if (yes) act(() => api.keys.setChats(workspace.id, k.id, true), `${k.name} goes to chats started from now on.`);
          }}
        />
      )}
      {data?.available !== false && (
        <Group title="Add">
          <button type="button" className="s-row s-link" ref={addRow} onClick={() => (setSaid(null), setAdding(true))}>
            <div className="s-text">
              <div className="s-label">Add a key…</div>
              <div className="s-detail">Encrypted at once. Models never see it unless chats get it.</div>
            </div>
            <Value>{""}</Value>
          </button>
          <button
            type="button"
            className="s-row s-link"
            onClick={() =>
              act(async () => {
                const r = await api.keys.importEnv(workspace.id);
                if (r) setSaid(`${plural(r.saved, "key")} from ${r.fileName}.${r.added ? ` ${r.added === 1 ? "The new one is" : `The ${r.added} new ones are`} Only you: choose Chats for any chats need.` : ""}`);
              })
            }
          >
            <div className="s-text">
              <div className="s-label">Import a .env file…</div>
              <div className="s-detail">Each NAME=value line becomes a key.</div>
            </div>
            <Value>{""}</Value>
          </button>
        </Group>
      )}
      {/* Mounted from the start, so what happened is announced. */}
      <div className="s-detail" role="status">{said ?? ""}</div>
      {sync && !sync.elsewhere && !sync.joined && (
        <button type="button" className="s-row s-link s-notice" onClick={goSecurity}>
          <div className="s-text">
            <div className="s-label">{`Keys saved here stay on this ${pcWord()} for now`}</div>
            <div className="s-detail">Let this {pcWord()} in under PCs & security, and its keys go to your other PCs, encrypted.</div>
          </div>
          <Value>{""}</Value>
        </button>
      )}
      {adding && (
        <AddKeySheet
          workspace={workspace}
          saved={keys.map((k) => k.name)}
          close={(done) => {
            setAdding(false);
            requestAnimationFrame(() => addRow.current?.focus());
            if (done) {
              setSaid(done);
              load();
            }
          }}
        />
      )}
    </>
  );
}

export function SettingsApp() {
  const asked = location.hash.split("/")[2] ?? "";
  const initial = (OLD_SECTIONS[asked] ?? asked) as Section;
  const [section, setSection] = useState<Section>(SECTIONS.some((s) => s.id === initial) ? initial : "general");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [sync, setSync] = useState<SyncStatus | null>(null);
  // The Microsoft Store's version sets up sync in a window of its own.
  const [store, setStore] = useState(false);
  useEffect(() => void api.setup.state().then((s) => setStore(!!s)), []);
  const [sidebar, setSidebar] = useState<SidebarData | null>(null);
  // The workspace the Workspace group is for: this window's at first, any other from the switcher.
  const [workspaces, setWorkspaces] = useState<{ list: WorkspaceInfo[]; current: string } | null>(null);
  const [wsId, setWsId] = useState<string | null>(null);
  const [wsFailed, setWsFailed] = useState(false);
  useEffect(() => {
    const load = () =>
      void api.workspace.list().then(
        (r) => (setWorkspaces({ list: r.workspaces.filter((w) => !w.disconnected && (w.setUp || w.id === r.current)), current: r.current }), setWsFailed(false)),
        () => setWsFailed(true),
      );
    load();
    return api.on("workspaces-changed", load);
  }, []);
  const ws = workspaces?.list.find((w) => w.id === (wsId ?? workspaces.current)) ?? workspaces?.list.find((w) => w.id === workspaces.current) ?? null;
  const elsewhere = !!ws && !!workspaces && ws.id !== workspaces.current;
  const [importingChats, setImportingChats] = useState(false);
  const [imported, setImported] = useState<string | null>(null);
  const importRow = useRef<HTMLButtonElement>(null);
  // A result for one workspace isn't shown under another.
  useEffect(() => setImported(null), [ws?.id]);

  useEffect(() => {
    void api.settings.get().then(setSettings);
    void api.app.info().then(setInfo);
    void api.sync.status().then(setSync);
    void api.list.sidebar().then(setSidebar);
    const a = api.on("settings-changed", setSettings);
    const b = api.on("sync-status", setSync);
    return () => {
      a();
      b();
    };
  }, []);

  const set = (patch: Partial<Settings>) => void api.settings.set(patch).then(setSettings);
  if (!settings || !info) return <div className="settings" />;
  const mapped = sidebar?.projects.filter((p) => p.folder || settings.folders[p.id]).length ?? Object.keys(settings.folders).length;

  return (
    <div className="settings">
      <nav className="s-nav" aria-label="Settings sections">
        <div className="s-nav-title drag">Settings</div>
        <div className="s-nav-head" id="s-nav-app">This app</div>
        <div role="group" aria-labelledby="s-nav-app" className="s-nav-group">
          {APP_SECTIONS.map((s) => (
            <button key={s.id} type="button" className="sb-item" aria-current={section === s.id} onClick={() => setSection(s.id)}>
              <Icon name={s.icon} className="lead-glyph" />
              <span className="sb-label">{s.label}</span>
            </button>
          ))}
        </div>
        <div className="s-nav-head" id="s-nav-ws">Workspace</div>
        {ws && workspaces && (
          <Picker
            label="Workspace"
            className="s-ws-switch"
            value={ws.id}
            leading={<span className="app-icon ws-badge small" aria-hidden="true">{ws.name.trim().charAt(0).toUpperCase() || "?"}</span>}
            options={workspaces.list.map((w) => ({ value: w.id, label: w.id === workspaces.current ? `${w.name} (this window)` : w.name }))}
            display={ws.name}
            onChange={(id) => setWsId(id)}
          />
        )}
        {wsFailed && !ws && <div className="s-detail" role="alert">Workspaces couldn't be loaded.</div>}
        <div role="group" aria-labelledby="s-nav-ws" className="s-nav-group">
          {WORKSPACE_SECTIONS.map((s) => (
            <button key={s.id} type="button" className="sb-item" aria-current={section === s.id} onClick={() => setSection(s.id)}>
              <Icon name={s.icon} className="lead-glyph" />
              <span className="sb-label">{s.label}</span>
            </button>
          ))}
        </div>
      </nav>
      <main className="s-main scroll">
        <header className="s-head drag">{SECTIONS.find((s) => s.id === section)?.label}</header>
        <div className="s-body">
          {section === "general" && (
            <>
              <Group>
                <Row label="Start at login" detail={`Keeps sync running in the ${isMac() ? "menu bar" : "notification area"}, so the window opens instantly.`}>
                  <Toggle label="Start at login" checked={settings.startAtLogin} onChange={(v) => set({ startAtLogin: v })} />
                </Row>
                <Row label="Show archived conversations" detail="Archived conversations stay synced; they are only hidden from the list.">
                  <Toggle label="Show archived conversations" checked={settings.showArchived} onChange={(v) => set({ showArchived: v })} />
                </Row>
              </Group>
            </>
          )}
          {section === "general" && (
            <Group title="Appearance">
              <Row label="Theme">
                <Segmented label="Theme" value={settings.theme} onChange={(v) => set({ theme: v })} options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
              </Row>
              {/* Mica is Windows' name; the same setting is the Mac's vibrancy, so it's called what it does there. */}
              <Row label="Sidebar material" detail={`${isMac() ? "Translucent" : "Mica"} lets the desktop colour show through the sidebar. Takes effect next time the window opens.`}>
                <Segmented label="Sidebar material" value={settings.windowMaterial} onChange={(v) => set({ windowMaterial: v })} options={[{ value: "mica", label: isMac() ? "Translucent" : "Mica" }, { value: "solid", label: "Solid" }]} />
              </Row>
            </Group>
          )}
          {section === "about" && (
            <>
              <Group title={`This ${pcWord()}`}>
                <MachineName name={info.machine} />
                <Row label="Version">
                  <Value chevron={null}>Pigeon {info.version}</Value>
                </Row>
                <Updates />
              </Group>
              <Accounts info={info} settings={settings} set={set} part="installed" />
              {/* A Mac always has Terminal, which Open in CLI uses there: nothing to report. */}
              {!isMac() && (
                <Group>
                  <Row label="Windows Terminal" detail="Open in CLI uses it; without it, a command prompt opens.">
                    <Value chevron={null}>{info.windowsTerminal ? "Found" : "Not found"}</Value>
                  </Row>
                </Group>
              )}
              <Group title="Help">
                <button type="button" className="s-row s-link" title={ISSUES_URL} onClick={() => void api.app.openExternal(reportProblemUrl(info.version, isMac() ? "Mac" : "Windows"))}>
                  <div className="s-text">
                    <div className="s-label">Report a problem</div>
                    <div className="s-detail">Opens a new issue on the app’s GitHub page, with the version filled in.</div>
                  </div>
                  <Value>GitHub</Value>
                </button>
              </Group>
            </>
          )}
          {elsewhere && (section === "sync" || section === "chats") && ws && (
            <div className="s-detail s-elsewhere" role="note">{section === "chats" ? `These switches are for this app, in every workspace. Bringing over earlier chats is for ${ws.name}.` : `Sync runs in each workspace's own window: these are for the one this window is in. ${ws.name}'s are in its window.`}</div>
          )}
          {section === "sync" && (
            <>
              <Group>
                <Row label="Sync automatically" detail={`Checks GitHub every ${settings.checkWhileOpenSeconds} s while the window is open and every ${Math.round(settings.checkFromTraySeconds / 60)} min from the ${isMac() ? "menu bar" : "tray"}.`}>
                  <Toggle label="Sync automatically" checked={settings.syncAutomatically} onChange={(v) => void api.sync.setPaused(!v)} />
                </Row>
                <Row label="Upload after a reply">
                  {sync?.uploadQuietSeconds != null ? (
                    <span className="s-value">
                      <Picker
                        label="Upload after a reply"
                        value={sync.uploadQuietSeconds}
                        options={[
                          { value: 60, label: "After 1 minute of quiet" },
                          { value: 120, label: "After 2 minutes of quiet" },
                          { value: 300, label: "After 5 minutes of quiet" },
                          // Another time, set elsewhere: shown as what it is.
                          ...([60, 120, 300].includes(sync.uploadQuietSeconds) ? [] : [{ value: sync.uploadQuietSeconds, label: `After ${sync.uploadQuietSeconds} seconds of quiet` }]),
                        ]}
                        onChange={(v) => {
                          // On failure the list snaps back to what the engine reports.
                          void api.sync.setUploadQuiet(v).then((r) => {
                            if (!r.ok) void api.sync.status().then(setSync);
                          });
                        }}
                      />
                    </span>
                  ) : (
                    <Value chevron={null}>After 2 minutes of quiet</Value>
                  )}
                </Row>
                <Row label="Keep Claude Code’s /resume up to date" detail={`Writes downloaded conversations into each project folder on this ${pcWord()}.`}>
                  <Toggle label="Keep Claude Code’s /resume up to date" checked={settings.keepResumeUpToDate} onChange={(v) => set({ keepResumeUpToDate: v })} />
                </Row>
              </Group>
              <Group title="Repository">
                {sync?.phase === "not-set-up" && store && (
                  <Row label="Sync isn’t set up" detail="Your chats are only on this PC.">
                    <Button kind="primary" onClick={() => void api.setup.openSync()}>
                      Set up sync…
                    </Button>
                  </Row>
                )}
                <button type="button" className="s-row s-link" title={sync?.repoWebUrl ?? undefined} onClick={() => sync?.repoWebUrl && void api.app.openExternal(sync.repoWebUrl)}>
                  <div className="s-text">
                    <div className="s-label">GitHub repository</div>
                  </div>
                  <Value title={info.repo ?? undefined} chevron={sync?.repoWebUrl ? "right" : null}>
                    {info.repo ? `${repoName(info.repo)} (private)` : "Not set up"}
                  </Value>
                </button>
                <Disclosure label="Storage" detail="Optimising uploads only the new part of each conversation." value={bytes(sync?.repoSizeBytes ?? null) || "…"}>
                  <div className="s-text">
                    <div className="s-detail">
                      The repository keeps every version of every conversation, so it grows with each upload. Optimising starts a fresh history that stores conversations in parts and keeps the old history on an archive branch. It becomes available once every PC runs the new sync.
                    </div>
                  </div>
                </Disclosure>
              </Group>
              <div className="s-actions">
                <Button disabled title="Available once every PC runs the new sync">
                  Optimise storage…
                </Button>
                <Button kind="plain" onClick={() => void api.sync.openLog()}>
                  Open sync log
                </Button>
              </div>
            </>
          )}
          {section === "sync" && (
            <Group title={`Where each project lives on this ${pcWord()}  ·  ${mapped} mapped`}>
              {(sidebar?.projects ?? []).map((p) => (
                <Row key={p.id} label={p.label} detail={settings.folders[p.id] ?? p.folder ?? `Not on this ${pcWord()} yet. Open in CLI asks for the folder once.`}>
                  <Value chevron={null}>{plural(p.count, "conversation")}</Value>
                </Row>
              ))}
            </Group>
          )}
          {WORKSPACE_SECTIONS.some((x) => x.id === section) && !ws && <div className="s-detail" role={wsFailed ? "alert" : "status"}>{wsFailed ? "Workspaces couldn't be loaded." : "Loading"}</div>}
          {section === "accounts" && ws && <Accounts key={ws.id} info={info} settings={settings} set={set} only={ws.id} part="accounts" />}
          {section === "browser" && ws && <WorkspaceBrowserSettings key={ws.id} workspace={ws} />}
          {section === "passwords" && ws && <PasswordsPage key={ws.id} workspace={ws} part="passwords" goSecurity={() => setSection("security")} />}
          {section === "keys" && ws && <KeySettings key={ws.id} workspace={ws} goSecurity={() => setSection("security")} />}
          {section === "security" && ws && <PasswordsPage key={`${ws.id}-security`} workspace={ws} part="security" />}
          {section === "chats" && (
            <>
            <Group title="Persistent mode">
              <Row label="Token budget for one goal" detail="A goal stops when it has used this many tokens, so it can't use up your week's limit by itself.">
                <Segmented
                  label="Token budget for one goal"
                  value={String(settings.goalTokenBudget)}
                  onChange={(v) => set({ goalTokenBudget: Number(v) })}
                  options={[
                    { value: "1000000", label: "1M" },
                    { value: "5000000", label: "5M" },
                    { value: "20000000", label: "20M" },
                    { value: "0", label: "No limit" },
                  ]}
                />
              </Row>
            </Group>
            <Group title="Switching models">
              <Row label="When you switch models mid-chat" detail="Whole chat: the new model reads the chat (from its last summary on). Handoff: the model you leave writes a short brief, and the new one starts from that.">
                <Segmented
                  label="When you switch models mid-chat"
                  value={settings.switchHandover}
                  onChange={(v) => set({ switchHandover: v })}
                  options={[
                    { value: "whole", label: "Whole chat" },
                    { value: "handoff", label: "Handoff" },
                    { value: "ask", label: "Ask each time" },
                  ]}
                />
              </Row>
            </Group>
            <Group>
              <Row label="Ask before tools run" detail="New chats start in this mode, on any model. Bypassing permissions is not offered.">
                <Segmented
                  label="Default permission mode"
                  value={settings.defaultPermissionMode}
                  onChange={(v) => set({ defaultPermissionMode: v })}
                  options={[
                    { value: "default", label: "Ask first" },
                    { value: "acceptEdits", label: "Accept edits" },
                    { value: "auto", label: "Auto" },
                    { value: "plan", label: "Plan" },
                  ]}
                />
              </Row>
            </Group>
            <Group title="Earlier chats">
              <button type="button" className="s-row s-link" ref={importRow} onClick={() => (setImported(null), setImportingChats(true))}>
                <div className="s-text">
                  <div className="s-label">Bring over earlier chats…</div>
                  <div className="s-detail">{`From Claude Code or Codex on this ${pcWord()}, into ${ws?.name ?? "this workspace"}.`}</div>
                </div>
                <Value>{""}</Value>
              </button>
            </Group>
            <div className="s-detail" role="status">{imported ?? ""}</div>
            {importingChats && ws && (
              <ImportChatsSheet
                workspace={ws}
                close={(done) => {
                  setImportingChats(false);
                  if (done) setImported(done);
                  requestAnimationFrame(() => importRow.current?.focus());
                }}
              />
            )}
            <Group title="Usage limits">
              <Row label="When a limit is reached, switch to the matching model" detail="The chat carries on with another company's model of the same ability, which gets the whole chat. Each company once per message of yours, so it never goes back and forth.">
                <Toggle label="When a limit is reached, switch to the matching model" checked={settings.switchOnLimit} onChange={(v) => set({ switchOnLimit: v })} />
              </Row>
              <Row label="When every plan is at its limit, carry on when one resets" detail="Sends “Carry on” at the reset time. Anything you do in the chat first cancels it.">
                <Toggle label="When every plan is at its limit, carry on when one resets" checked={settings.carryOnAtReset} onChange={(v) => set({ carryOnAtReset: v })} />
              </Row>
            </Group>
            <Group title="Shared with every model">
              <Row label="Project instructions" detail="Codex also follows your CLAUDE.md files, yours and each project's.">
                <Toggle label="Share project instructions with every model" checked={settings.shareInstructions} onChange={(v) => set({ shareInstructions: v })} />
              </Row>
              <Row label="Connected tools" detail="Every model uses the MCP servers you set up for Claude Code. A server you signed in to asks once more, for Codex.">
                <Toggle label="Share connected tools with every model" checked={settings.shareTools} onChange={(v) => set({ shareTools: v })} />
              </Row>
              <ClaudeOnly />
            </Group>
            <Group title="Agents">
              <Row label="Let agents start other models" detail="Claude can start a Codex agent and Codex a Claude one, each on its own plan.">
                <Toggle label="Let agents start other models" checked={settings.agentsStartModels} onChange={(v) => set({ agentsStartModels: v })} />
              </Row>
            </Group>
            <Group title="Models agents may start">
              <Row label="Claude models" detail={`Anthropic${SEP}your Claude plan`}>
                <Toggle label="Agents may start Claude models" checked={settings.agentsStartClaude} disabled={!settings.agentsStartModels} onChange={(v) => set({ agentsStartClaude: v })} />
              </Row>
              <Row label="OpenAI models" detail={`OpenAI${SEP}your ChatGPT plan`}>
                <Toggle label="Agents may start OpenAI models" checked={settings.agentsStartOpenAI} disabled={!settings.agentsStartModels} onChange={(v) => set({ agentsStartOpenAI: v })} />
              </Row>
              <Row label="Google models" detail={`Google${SEP}your Google AI plan, through Antigravity`}>
                <Toggle label="Agents may start Google models" checked={settings.agentsStartGoogle} disabled={!settings.agentsStartModels} onChange={(v) => set({ agentsStartGoogle: v })} />
              </Row>
            </Group>
            </>
          )}
          {section === "shortcuts" && (
            <Group>
              {[
                ["Search", keyLabel("Ctrl+K")],
                ["New chat", keyLabel("Ctrl+N")],
                ["Show or hide the sidebar", keyLabel("Ctrl+B")],
                ["Focus mode: only the chat and usage", keyLabel("Ctrl+F")],
                ["Switch model", "Up, Down"],
                ["Switch model (while typing several lines)", ctrlLabel("Ctrl+M")],
                ["Previous or next workspace (not typing)", "Left, Right"],
                ["All · Updated · Live", keyLabel("Ctrl+1 2 3")],
                ["Pin", keyLabel("Ctrl+D")],
                ["Archive", keyLabel("Ctrl+E")],
                ["Rename", "F2"],
                ["Copy the resume command", keyLabel("Ctrl+Shift+C")],
                ["Delete from all PCs", keyLabel("Del")],
                ["Open in CLI", keyLabel("Ctrl+Shift+O")],
                ["Sync now", keyLabel("Ctrl+Shift+S")],
                ["Settings", keyLabel("Ctrl+,")],
                ["Show every shortcut", `Hold ${keyLabel("Ctrl")}`],
              ].map(([l, k]) => (
                <Row key={l} label={l}>
                  <span className="kbd">{k}</span>
                </Row>
              ))}
            </Group>
          )}
        </div>
      </main>
    </div>
  );
}
