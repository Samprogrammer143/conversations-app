import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AgyAccount, AppInfo, CodexAccount, Settings, SidebarData, SyncStatus, WorkspaceInfo } from "../../shared/types";
import { Icon } from "../components/Icon";
import { ConfirmSheet } from "../components/ConfirmSheet";
import { bypassConfirm } from "../lib/bypass-confirm";
import { composerMode } from "../../shared/chat-mode";
import { Button, IconButton, Segmented, Toggle } from "../components/controls";
import { api } from "../lib/api";
import { SEP, bytes, plural, time24 } from "../lib/format";
import { ctrlLabel, isMac, keyLabel } from "../lib/keys";
import { pcWord } from "../lib/platform";
import { reportProblemUrl } from "../../shared/links";
import { SignInSheet, signInWorkspace } from "./Workspaces";
import { Picker } from "../components/Picker";
import { ImportChatsSheet } from "./ImportChats";
import { KeptChatsRow } from "./KeptChats";
import { PeoplePage, SharePage } from "./People";
import { SetupRestSettings } from "./SetupRest";
import { FollowSettings } from "./setup/Projects";
import { Pixels, SMALL } from "./Percy";
import { BrowserSettings } from "./settings/Browser";
import { ConnectionsSettings } from "./settings/Connections";
import { DevicesSettings } from "./settings/Devices";
import { Disclosure, Group, LinkRow, Nav, Row, Value, type SettingsNav } from "./settings/parts";
import { PasswordsAndKeys } from "./settings/Passwords";
import { PercySettings } from "./settings/Percy";

type Section = "general" | "shortcuts" | "about" | "connections" | "percy" | "people" | "chats" | "sync" | "browser" | "passwords" | "devices";
// Two groups (Figma "Settings tidy-up" S0): this app on this PC, then the workspace chosen at the
// top of its group, which every page below it is for. One question to a page: what is it connected
// to, what may models do on websites, which secrets are kept, which devices is it on.
const APP_SECTIONS: { id: Section; label: string; icon: string }[] = [
  { id: "general", label: "General", icon: "settings" },
  { id: "shortcuts", label: "Shortcuts", icon: "keyboard" },
  { id: "about", label: "About", icon: "info" },
];
const WORKSPACE_SECTIONS: { id: Section; label: string; icon: string }[] = [
  { id: "connections", label: "Connections", icon: "plug" },
  { id: "percy", label: "Percy", icon: "percy" },
  { id: "people", label: "People", icon: "users" },
  { id: "chats", label: "Chats", icon: "message-square" },
  { id: "sync", label: "Sync & folders", icon: "refresh-cw" },
  { id: "browser", label: "Browser", icon: "globe" },
  { id: "passwords", label: "Passwords & keys", icon: "lock" },
  { id: "devices", label: "PCs & phones", icon: "monitor" },
];
const SECTIONS = [...APP_SECTIONS, ...WORKSPACE_SECTIONS];
// Links from before pages were joined or renamed.
const OLD_SECTIONS: Record<string, Section> = { claude: "chats", appearance: "general", folders: "sync", setup: "sync", share: "people", accounts: "connections", keys: "passwords", security: "devices" };
/** "percy/permissions": a section, and the page behind it. */
const place = (to: string): { section: Section; sub: string | null } | null => {
  const [id, ...rest] = to.split("/");
  const section = (OLD_SECTIONS[id] ?? id) as Section;
  return SECTIONS.some((s) => s.id === section) ? { section, sub: rest.join("/") || null } : null;
};

const BETA_CONFIRM = () => ({
  title: `Get beta versions on this ${pcWord()}?`,
  why: "Betas are test versions. New things arrive here first, and some may not work properly yet. Your other PCs aren’t changed, and turning this off goes back to the normal version.",
  confirm: "Get beta versions",
  keep: "Cancel",
  plain: true,
});

/** Updates (Figma J1 to J3): automatic (the default) or only when you check, a check now, and beta versions. */
function Updates() {
  const [state, setState] = useState<{ on: boolean; available: boolean } | null>(null);
  const [betas, setBetas] = useState<{ on: boolean; running: boolean; normal: string | null } | null>(null);
  const [asking, setAsking] = useState(false);
  const [ready, setReady] = useState<string | null>(null);
  const [check, setCheck] = useState<{ kind: "idle" | "checking" | "latest" | "error"; text?: string }>({ kind: "idle" });
  useEffect(() => {
    // Read again whenever the window comes back: another workspace's window may have changed it.
    const read = () => {
      void api.app.autoUpdates().then(setState);
      void api.app.betas().then(setBetas);
      void api.app.updateReady().then(setReady);
    };
    read();
    window.addEventListener("focus", read);
    const off = api.on("update-ready", setReady);
    return () => {
      window.removeEventListener("focus", read);
      off();
    };
  }, []);
  const checkWith = async (ask: () => Promise<{ ready: string | null; error?: string }>) => {
    setCheck({ kind: "checking" });
    const r = await ask().catch(() => null);
    if (r) setReady(r.ready);
    setCheck(r?.error ? { kind: "error", text: r.error } : r?.ready ? { kind: "idle" } : r ? { kind: "latest" } : { kind: "error", text: "Couldn't check for updates." });
  };
  const turnBetas = async (on: boolean) => {
    setBetas((b) => b && { ...b, on });
    await checkWith(() => api.app.setBetas(on));
    void api.app.betas().then(setBetas);
  };
  if (!state?.available) return null;
  const checking = check.kind === "checking";
  const detail = checking ? "Checking…" : check.kind === "error" ? check.text : ready ? `Version ${ready} is ready.` : check.kind === "latest" ? "You have the latest version." : undefined;
  return (
    <>
      <Group title="Updates">
        <Row label="Update automatically" detail={state.on ? "New versions load when Pigeon restarts." : "Pigeon stays on this version until you check for updates."}>
          <Toggle label="Update automatically" checked={state.on} onChange={(v) => void api.app.setAutoUpdates(v).then(setState)} />
        </Row>
        <div className="s-live" aria-live="polite" style={{ display: "contents" }}>
          <Row label="Check for updates" detail={detail}>
            {ready && !checking ? (
              <button type="button" className="btn btn-primary btn-small" onClick={() => void api.app.restart()}>
                Restart
              </button>
            ) : (
              <button type="button" className="btn btn-secondary btn-small" disabled={checking} onClick={() => void checkWith(() => api.app.checkForUpdates())}>
                Check now
              </button>
            )}
          </Row>
        </div>
      </Group>
      {betas && (
        <Group note={betas.on ? "Something wrong? Report it below, and say it’s the beta." : `For this ${pcWord()} only. Your other PCs stay on the normal version.`}>
          <Row
            label="Beta versions"
            detail={betas.on ? `Betas are test versions and may have problems. Turn off to go back to ${betas.normal ?? "the normal version"}.` : "Test versions with new things early. They may have problems. Turning this off goes back to the normal version."}
          >
            <Toggle label="Beta versions" checked={betas.on} disabled={checking} onChange={(v) => (v ? setAsking(true) : void turnBetas(false))} />
          </Row>
        </Group>
      )}
      {asking && (
        <ConfirmSheet
          c={BETA_CONFIRM()}
          close={(yes) => {
            setAsking(false);
            if (yes) void turnBetas(true);
          }}
        />
      )}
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

/** Another workspace's sign-ins (Settings > Connections with it chosen): this window can only sign it in to Claude. */
function Accounts({ only }: { only: string }) {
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
        setList(r.workspaces.filter((w) => w.setUp && !w.disconnected && w.id === only));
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

/** Claude Code on this PC: its version, or (the Store's version) Install. */
function ClaudeInstalled({ info }: { info: AppInfo }) {
  const [claude, setClaude] = useState(info.claude);
  const [store, setStore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setClaude(info.claude), [info]);
  useEffect(() => void api.setup.state().then((s) => setStore(!!s)), []);
  const install = async () => {
    setErr(null);
    setBusy(true);
    const r = await api.app.installClaude();
    setBusy(false);
    if (!r.ok) setErr(r.err ?? "That didn't work");
    setClaude(await api.app.checkClaude());
  };
  const missing = store ? "Not installed. Install it to use Claude." : "Install it with npm install -g @anthropic-ai/claude-code";
  return (
    <Row label="Claude Code" detail={err ?? (busy ? "Installing Claude Code from Anthropic…" : (claude.path ?? missing))}>
      {store && !claude.found ? (
        <Button kind="secondary" disabled={busy} onClick={() => void install()}>
          {busy ? "Installing…" : "Install Claude Code"}
        </Button>
      ) : (
        <Value chevron={null} keep>
          {claude.found ? `Version ${claude.version ?? "?"}` : "Not found"}
        </Value>
      )}
    </Row>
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

function DefaultPermissionMode({ settings, set }: { settings: Settings; set: (patch: Partial<Settings>) => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = async (yes: boolean) => {
    setAsking(false);
    if (!yes) return;
    setBusy(true);
    try {
      setError(await api.settings.confirmBypass());
    } catch {
      setError("Couldn’t confirm that choice. Try again in Settings.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Group>
      <Row label="Ask before tools run" detail={`New chats you start in this workspace on this ${pcWord()}. You can change the mode in any chat. Percy’s chats and automations don’t inherit bypass.`}>
        <Picker
          label="Default permission mode"
          disabled={busy}
          value={composerMode(settings, null)}
          leading={settings.bypassNewChats && <Icon name="triangle-alert" size={14} />}
          onChange={(v) => {
            setError(null);
            if (v === "bypassPermissions") setAsking(true);
            else set({ defaultPermissionMode: v });
          }}
          options={[
            { value: "default", label: "Ask first" },
            { value: "acceptEdits", label: "Accept edits" },
            { value: "auto", label: "Auto" },
            { value: "plan", label: "Plan" },
            { value: "bypassPermissions", label: "Bypass permissions" },
          ]}
        />
      </Row>
      {error && <div className="s-detail s-warn" role="alert">{error}</div>}
      {asking && <ConfirmSheet c={bypassConfirm(`this ${pcWord()} or a connected server`, true, true)} close={confirm} />}
    </Group>
  );
}

export function SettingsApp() {
  const asked = decodeURIComponent(location.hash.split("/").slice(2).join("/"));
  const [at, setAt] = useState(() => place(asked) ?? { section: "general" as Section, sub: null });
  const { section, sub } = at;
  // Settings > People > Share this workspace (the sidebar's + beside People opens it at once).
  const [sharing, setSharing] = useState(asked === "share");
  const [head, setHead] = useState<{ title: string; back: () => void } | null>(null);
  const main = useRef<HTMLElement>(null);
  const go = (s: Section, to: string | null = null) => (setAt({ section: s, sub: to }), setSharing(false));
  // A page behind a section starts at its top, and the way back returns to where you were.
  const from = useRef(0);
  useLayoutEffect(() => {
    if (main.current) main.current.scrollTop = sub ? 0 : from.current;
  }, [sub]);
  useLayoutEffect(() => {
    from.current = 0;
    if (main.current) main.current.scrollTop = 0;
  }, [section]);
  const nav: SettingsNav = {
    sub,
    open: (to) => {
      if (!sub) from.current = main.current?.scrollTop ?? 0;
      setAt({ section, sub: to });
    },
    go: (to, then = null) => {
      const next = place(to);
      if (next) go(next.section, then);
    },
    head: setHead,
  };
  useEffect(
    () =>
      api.on("settings-section", (to) => {
        const next = place(to);
        if (!next) return;
        setAt(next);
        setSharing(to === "share");
        // (It was asked for in the app's window: about the workspace that one is in.)
        setWsId(null);
      }),
    [],
  );
  const [settings, setSettings] = useState<Settings | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [sync, setSync] = useState<SyncStatus | null>(null);
  // (On failure the switch goes back to what the engine reports.)
  const [leaveOutFailed, setLeaveOutFailed] = useState<string | null>(null);
  const leaveOut = (what: "images" | "logs", on: boolean) => {
    setLeaveOutFailed(null);
    setSync((s) => s && { ...s, leaveOut: s.leaveOut && { ...s.leaveOut, [what]: on } });
    void api.sync.setLeaveOut(what, on).catch(() => ({ ok: false, err: undefined })).then((r) => {
      if (r.ok) return;
      setLeaveOutFailed(r.err ?? "That couldn’t be changed. Try again.");
      void api.sync.status().then(setSync);
    });
  };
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
    <Nav.Provider value={nav}>
    <div className="settings">
      <nav className="s-nav" aria-label="Settings sections">
        <div className="s-nav-title drag">Settings</div>
        <div className="s-nav-head" id="s-nav-app">This app</div>
        <div role="group" aria-labelledby="s-nav-app" className="s-nav-group">
          {APP_SECTIONS.map((s) => (
            <button key={s.id} type="button" className="sb-item" aria-current={section === s.id} onClick={() => go(s.id)}>
              {s.id === "percy" ? <Pixels px={SMALL} w={16} x0={0} y0={0} cols={16} rows={16} size={1} /> : <Icon name={s.icon} className="lead-glyph" />}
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
            onChange={(id) => (setWsId(id), setAt({ section, sub: null }))}
          />
        )}
        {wsFailed && !ws && <div className="s-detail" role="alert">Workspaces couldn't be loaded.</div>}
        <div role="group" aria-labelledby="s-nav-ws" className="s-nav-group">
          {WORKSPACE_SECTIONS.map((s) => (
            <button key={s.id} type="button" className="sb-item" aria-current={section === s.id} onClick={() => go(s.id)}>
              {s.id === "percy" ? <Pixels px={SMALL} w={16} x0={0} y0={0} cols={16} rows={16} size={1} /> : <Icon name={s.icon} className="lead-glyph" />}
              <span className="sb-label">{s.label}</span>
            </button>
          ))}
        </div>
      </nav>
      <main className="s-main scroll" ref={main}>
        <header className="s-head drag">
          {section === "people" && sharing ? (
            <>
              <IconButton icon="chevron-left" label="Back to People" className="s-back" onClick={() => setSharing(false)} />
              Share this workspace
            </>
          ) : head ? (
            <>
              <IconButton icon="arrow-left" label={`Back (${keyLabel("Alt+Left")})`} className="s-back" onClick={head.back} />
              <span className="ellipsis">{head.title}</span>
            </>
          ) : (
            SECTIONS.find((s) => s.id === section)?.label
          )}
        </header>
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
              <Group>
                <MachineName name={info.machine} />
                <Row label="Version">
                  <Value chevron={null}>{info.version}</Value>
                </Row>
              </Group>
              <Updates />
              <Group title={`Installed on this ${pcWord()}`}>
                <ClaudeInstalled info={info} />
                <CodexInstalled />
                <AgyInstalled />
                {/* A Mac always has Terminal: nothing to report. */}
                {!isMac() && (
                  <Row label="Windows Terminal" detail={info.windowsTerminal ? undefined : "Sign-ins that need a terminal open a command prompt instead."}>
                    <Value chevron={null}>{info.windowsTerminal ? "Found" : "Not found"}</Value>
                  </Row>
                )}
              </Group>
              <Group title="Help">
                <LinkRow label="Report a problem" detail="Opens GitHub with the version filled in." onClick={() => void api.app.openExternal(reportProblemUrl(info.version, isMac() ? "Mac" : "Windows"))} />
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
                {sync?.leaveOut && (
                  <>
                    <Row label="Leave pictures out" detail={`Uploads from this ${pcWord()} get a short note in place of each picture and PDF. The chat here keeps them. What’s on GitHub already stays.`}>
                      <Toggle label="Leave pictures out" checked={sync.leaveOut.images} onChange={(v) => leaveOut("images", v)} />
                    </Row>
                    <Row label="Leave helper logs out" detail={`Uploads skip what subagents wrote and saved tool output. The chat itself still opens and carries on without them. With either of these on, Claude Code no longer deletes old chats on this ${pcWord()}.`}>
                      <Toggle label="Leave helper logs out" checked={sync.leaveOut.logs} onChange={(v) => leaveOut("logs", v)} />
                    </Row>
                    {leaveOutFailed && <p className="s-detail s-wrong" role="alert">{leaveOutFailed}</p>}
                  </>
                )}
                <Row label="Keep Claude Code’s /resume up to date" detail={`Writes downloaded conversations into each project folder on this ${pcWord()}.`}>
                  <Toggle label="Keep Claude Code’s /resume up to date" checked={settings.keepResumeUpToDate} onChange={(v) => set({ keepResumeUpToDate: v })} />
                </Row>
              </Group>
              {!elsewhere && ws && (
                <>
                  <KeptChatsRow workspace={ws} />
                  <FollowSettings />
                  <SetupRestSettings />
                </>
              )}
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
                <Row key={p.id} label={p.label} detail={settings.folders[p.id] ?? p.folder ?? `Not on this ${pcWord()} yet. A chat in it asks for the folder once.`}>
                  <Value chevron={null}>{plural(p.count, "conversation")}</Value>
                </Row>
              ))}
            </Group>
          )}
          {WORKSPACE_SECTIONS.some((x) => x.id === section) && !ws && <div className="s-detail" role={wsFailed ? "alert" : "status"}>{wsFailed ? "Workspaces couldn't be loaded." : "Loading"}</div>}
          {section === "connections" && ws && (elsewhere ? <Accounts key={ws.id} only={ws.id} /> : <ConnectionsSettings key={ws.id} workspace={ws} />)}
          {section === "percy" && ws && (elsewhere ? <div className="s-detail" role="note">{`${ws.name}’s Percy is in its own window: open that one to change him.`}</div> : <PercySettings />)}
          {section === "people" && ws && (sharing ? <SharePage key={ws.id} workspace={ws} /> : <PeoplePage key={ws.id} workspace={ws} here={!elsewhere} onShare={() => setSharing(true)} />)}
          {section === "browser" && ws && <BrowserSettings key={ws.id} workspace={ws} />}
          {section === "passwords" && ws && <PasswordsAndKeys key={ws.id} workspace={ws} />}
          {section === "devices" && ws && <DevicesSettings key={ws.id} workspace={ws} />}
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
            <DefaultPermissionMode settings={settings} set={set} />
            <Group title="Earlier chats">
              <button type="button" className="s-row s-link" ref={importRow} onClick={() => (setImported(null), setImportingChats(true))}>
                <div className="s-text">
                  <div className="s-label">Bring over earlier chats…</div>
                  <div className="s-detail">{`From coding tools or exported files on this ${pcWord()}, into ${ws?.name ?? "this workspace"}.`}</div>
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
            <Group title="Projects">
              <Row label="Put new chats in the right project" detail="Once it’s clear what a new or imported chat is about, it moves to that project by itself. You can undo each move. It uses a little of your Claude, ChatGPT or Google plan.">
                <Toggle label="Put new chats in the right project" checked={settings.sortNewChats} onChange={(v) => set({ sortNewChats: v })} />
              </Row>
            </Group>
            <Group title="Usage limits">
              <Row label="When a limit is reached, switch to the matching model" detail="The chat carries on with another company's model of the same ability, which gets the whole chat. Agents it starts on other models move the same way. Each company once per message of yours, so it never goes back and forth.">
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
    </Nav.Provider>
  );
}
