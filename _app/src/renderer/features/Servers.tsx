// Your own servers, over SSH (Figma "Your own server", V1 to V7): connecting one, checking its
// fingerprint, setting it up and signing in there, opening a folder on it, its menu, and the line
// above the message box while it can't be reached.

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ServerAsk, ServerConnected, ServerFolders, ServerInfo, ServerTool } from "../../shared/types";
import { Button, Segmented, Spinner, Toggle } from "../components/controls";
import { ConfirmSheet } from "../components/ConfirmSheet";
import { Icon } from "../components/Icon";
import { api } from "../lib/api";

import { pcWord } from "../lib/platform";
import { useStore } from "../lib/store";
import { ENGINE_OF, companyFor } from "./AgentCall";
import { PopMenu, type MenuItem } from "./Projects";

type Fingerprint = { type: string; sha256: string };

export type ServerSheet =
  | { kind: "connect"; name?: string }
  | { kind: "confirm"; id: string; fingerprint: Fingerprint; then?: ServerSheet }
  | { kind: "password"; id: string; err: string | null; then?: ServerSheet }
  | { kind: "setup"; id: string }
  | { kind: "folder"; id: string }
  | { kind: "remove"; id: string };

const show = (sheet: ServerSheet | null) => useStore.setState({ serverSheet: sheet });
const errorText = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
const NO = (e: unknown): ServerConnected => ({ ok: false, err: errorText(e) });

/** "203.0.113.10", of what was typed ("sam@203.0.113.10 -p 2222"). */
const hostOf = (address: string) => address.replace(/^ssh(\.exe)?\s+/i, "").replace(/-p\s*\d+/, "").trim().split("@").pop() || address;

/** What stands between you and a server, as the sheet that sorts it out (null: it only has a reason). */
function sheetFor(r: ServerConnected, s: ServerInfo | undefined, then?: ServerSheet): ServerSheet | null {
  if (r.ok || !r.id) return null;
  if ("fingerprint" in r) return { kind: "confirm", id: r.id, fingerprint: r.fingerprint, then };
  if (s?.auth === "password" && (r.needs === "password" || r.needs === "refused")) return { kind: "password", id: r.id, err: r.needs === "refused" ? r.err : null, then };
  return null;
}

/** Connects a server you have, with you there to answer; then goes on to `then`. */
export async function connectServer(id: string, then?: ServerSheet): Promise<void> {
  const r = await api.server.retry(id).catch(NO);
  if (r.ok) return then && show(then);
  const sheet = sheetFor(r, useStore.getState().servers?.find((s) => s.id === id), then);
  if (sheet) show(sheet);
  else if ("err" in r) useStore.getState().toast({ text: r.err, icon: "alert", durationMs: 10_000 });
}

// ------------------------------------------------------------------ the sheets' frame

/** A small modal: Tab stays inside, Escape closes the one on top. */
function Dialog({ title, why, close, onSubmit, children, className = "" }: { title: string; why?: ReactNode; close: () => void; onSubmit?: () => void; children?: ReactNode; className?: string }) {
  const id = useId();
  const scrim = useRef<HTMLDivElement>(null);
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const box = scrim.current;
    if (box && !box.contains(document.activeElement)) box.querySelector<HTMLElement>("h2")?.focus();
    const onKey = (e: KeyboardEvent) => {
      const all = document.querySelectorAll(".scrim");
      if (e.key === "Escape" && all[all.length - 1] === scrim.current) latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      requestAnimationFrame(() => before?.isConnected && !document.querySelector(".scrim") && before.focus());
    };
  }, []);
  const trap = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Tab") return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>("input:not(:disabled), button:not(:disabled)")].filter((x) => x.tabIndex >= 0);
    e.preventDefault();
    if (!items.length) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[at < 0 ? 0 : (at + (e.shiftKey ? items.length - 1 : 1)) % items.length]?.focus();
  };
  return (
    <div className="scrim" ref={scrim}>
      <form
        className={`s-dialog server-sheet ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={why ? `${id}-why` : undefined}
        onKeyDown={trap}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit?.();
        }}
      >
        <h2 id={`${id}-title`} tabIndex={-1}>
          {title}
        </h2>
        {why && (
          <p className="s-detail" id={`${id}-why`}>
            {why}
          </p>
        )}
        {children}
      </form>
    </div>
  );
}

function Field({ label, hint, error, ...input }: { label: string; hint?: string; error?: string | null } & React.InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="s-field">
      <label className="s-label" htmlFor={id}>
        {label}
      </label>
      <input id={id} spellCheck={false} autoComplete="off" autoCapitalize="off" aria-invalid={!!error} aria-describedby={error || hint ? `${id}-hint` : undefined} {...input} />
      {(error || hint) && (
        <span className="s-detail" id={`${id}-hint`} role={error ? "alert" : undefined} data-error={!!error}>
          {error || hint}
        </span>
      )}
    </div>
  );
}

const Remember = ({ on, set }: { on: boolean; set: (v: boolean) => void }) => (
  <div className="server-remember">
    <span className="s-detail">{`Remember it on this ${pcWord()}, encrypted. Otherwise Pigeon asks each time it connects.`}</span>
    <Toggle checked={on} onChange={set} label="Remember the password" />
  </div>
);

const Problem = ({ text }: { text: string | null }) =>
  text ? (
    <p className="s-detail server-problem" role="alert">
      {text}
    </p>
  ) : null;

/** A button that is busy: it says so, and can't be pressed twice. */
const Go = ({ busy, disabled, children, doing }: { busy: boolean; disabled?: boolean; children: ReactNode; doing: string }) => (
  <button type="submit" className="btn btn-primary" disabled={busy || disabled}>
    {busy && <Spinner size={12} />}
    {busy ? doing : children}
  </button>
);

export function ServerSheets() {
  const sheet = useStore((s) => s.serverSheet);
  const ask = useStore((s) => s.serverAsks[0]);
  const server = useStore((s) => (s.serverSheet && "id" in s.serverSheet ? s.servers?.find((x) => x.id === (s.serverSheet as { id: string }).id) : undefined));
  return (
    <>
      {sheet?.kind === "connect" && <Connect name={sheet.name ?? ""} />}
      {sheet?.kind === "confirm" && server && <Known key={sheet.id} s={server} sheet={sheet} />}
      {sheet?.kind === "password" && server && <Password key={sheet.id} s={server} sheet={sheet} />}
      {sheet?.kind === "setup" && server && <Setup key={sheet.id} s={server} />}
      {sheet?.kind === "folder" && server && <Folders key={sheet.id} s={server} />}
      {sheet?.kind === "remove" && server && <Remove s={server} />}
      {ask && <Ask key={ask.id} ask={ask} />}
    </>
  );
}

// ------------------------------------------------------------------ V1, V1b and V2: connecting

function Connect({ name: first }: { name: string }) {
  const [address, setAddress] = useState("");
  const [name, setName] = useState(first);
  const [auth, setAuth] = useState<"key" | "password">("key");
  const [keyFile, setKeyFile] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [finger, setFinger] = useState<Fingerprint | null>(null);
  // The one being tried: it goes again when the sheet is closed before it was ever in.
  const trying = useRef<string | null>(null);
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => void (closed.current = true);
  }, []);
  const forget = () => {
    if (trying.current) void api.server.cancel(trying.current);
    trying.current = null;
  };
  const close = () => {
    forget();
    show(null);
  };
  const run = async (f: () => Promise<ServerConnected>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await f().catch(NO);
    if (closed.current) {
      // (Closed meanwhile: it isn't kept, even if it got in.)
      if (r.ok) void api.server.remove(r.id);
      else if (r.id) void api.server.cancel(r.id);
      return;
    }
    setBusy(false);
    if (r.ok) {
      trying.current = null;
      show({ kind: "setup", id: r.id });
      return;
    }
    trying.current = r.id ?? null;
    setFinger("fingerprint" in r ? r.fingerprint : null);
    if ("err" in r) setError(r.err);
  };
  const connect = () => {
    if (!address.trim() || (auth === "password" && !password)) return;
    void run(async () => {
      if (trying.current) await api.server.cancel(trying.current);
      trying.current = null;
      return api.server.connect({ address, name, auth, keyFile: auth === "key" ? keyFile : null, password: auth === "password" ? password : null, remember });
    });
  };
  if (finger) return <Fingerprinted host={hostOf(address)} finger={finger} busy={busy} close={close} yes={() => void run(() => api.server.confirm(trying.current!))} />;
  return (
    <Dialog title="Connect a server" why={`A computer you reach over SSH, such as a cloud machine. Chats on it work with the files there, and carry on when this ${pcWord()} is off.`} close={close} onSubmit={connect}>
      <Field label="Address" hint="What you’d type after ssh. Names from your SSH settings work too." autoFocus value={address} maxLength={300} onChange={(e) => setAddress(e.target.value)} />
      <Field label="Name" hint="What Pigeon calls it." value={name} maxLength={40} placeholder={address.trim() ? hostOf(address) : ""} onChange={(e) => setName(e.target.value)} />
      <div className="s-field">
        <span className="s-label">Sign in with</span>
        <div>
          <Segmented
            label="Sign in with"
            value={auth}
            options={[
              { value: "key", label: "SSH key" },
              { value: "password", label: "Password" },
            ]}
            onChange={(v) => {
              setAuth(v);
              setError(null);
            }}
          />
        </div>
      </div>
      {auth === "key" ? (
        <div className="s-field">
          <span className="s-label">SSH key</span>
          <div className="new-project-where">
            <input readOnly tabIndex={-1} aria-label="SSH key" value={keyFile ?? `The ones this ${pcWord()} already uses`} title={keyFile ?? undefined} />
            <Button onClick={() => void api.server.pickKey().then((k) => k && setKeyFile(k))}>Change…</Button>
          </div>
        </div>
      ) : (
        <>
          <Field label="Password" type="password" value={password} maxLength={1000} onChange={(e) => setPassword(e.target.value)} />
          <Remember on={remember} set={setRemember} />
        </>
      )}
      <Problem text={error} />
      <div className="s-actions-row">
        <Button kind="plain" onClick={close}>
          Cancel
        </Button>
        <Go busy={busy} disabled={!address.trim() || (auth === "password" && !password)} doing="Connecting…">
          Connect
        </Go>
      </div>
    </Dialog>
  );
}

function Fingerprinted({ host, finger, busy, close, yes }: { host: string; finger: Fingerprint; busy: boolean; close: () => void; yes: () => void }) {
  return (
    <Dialog key="fingerprint" title="Is this your server?" why={`This ${pcWord()} hasn’t connected to ${host} before. If you know its fingerprint, check that it matches. Pigeon stops and tells you if it ever changes.`} close={close} onSubmit={yes}>
      <div className="server-finger">
        <span>Fingerprint ({finger.type})</span>
        <code className="selectable">{finger.sha256}</code>
      </div>
      <div className="s-actions-row">
        <Button kind="plain" onClick={close}>
          Cancel
        </Button>
        <Go busy={busy} doing="Connecting…">
          Yes, connect
        </Go>
      </div>
    </Dialog>
  );
}

/** The fingerprint of a server that is in Pigeon already. */
function Known({ s, sheet }: { s: ServerInfo; sheet: Extract<ServerSheet, { kind: "confirm" }> }) {
  const [busy, setBusy] = useState(false);
  const yes = async () => {
    setBusy(true);
    const r = await api.server.confirm(s.id).catch(NO);
    setBusy(false);
    if (r.ok) return show(sheet.then ?? null);
    show(sheetFor(r, s, sheet.then));
    if ("err" in r && r.needs !== "password") useStore.getState().toast({ text: r.err, icon: "alert", durationMs: 10_000 });
  };
  return <Fingerprinted host={hostOf(s.address)} finger={sheet.fingerprint} busy={busy} close={() => show(null)} yes={() => void yes()} />;
}

function Password({ s, sheet }: { s: ServerInfo; sheet: Extract<ServerSheet, { kind: "password" }> }) {
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(sheet.err);
  const go = async () => {
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    const r = await api.server.password(s.id, password, remember).catch(NO);
    setBusy(false);
    if (r.ok) return show(sheet.then ?? null);
    if ("fingerprint" in r) return show(sheetFor(r, s, sheet.then));
    setError(r.err);
  };
  return (
    <Dialog title={`Sign in to ${s.name}`} why={`Pigeon needs your password for ${s.address}.`} close={() => show(null)} onSubmit={() => void go()}>
      <Field label="Password" type="password" autoFocus value={password} maxLength={1000} error={error} onChange={(e) => (setPassword(e.target.value), setError(null))} />
      <Remember on={remember} set={setRemember} />
      <div className="s-actions-row">
        <Button kind="plain" onClick={() => show(null)}>
          Cancel
        </Button>
        <Go busy={busy} disabled={!password} doing="Connecting…">
          Connect
        </Go>
      </div>
    </Dialog>
  );
}

/** Something ssh asks while it connects: a code from your phone, a key's passphrase. */
function Ask({ ask }: { ask: ServerAsk }) {
  const [text, setText] = useState("");
  const answer = (a: string | null) => void api.server.answer(ask.id, a);
  return (
    <Dialog title={`${ask.server} asks`} close={() => answer(null)} onSubmit={() => answer(text)}>
      <Field label={ask.question.replace(/:\s*$/, "") || "Your answer"} type={ask.secret ? "password" : "text"} autoFocus value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} />
      <div className="s-actions-row">
        <Button kind="plain" onClick={() => answer(null)}>
          Cancel
        </Button>
        <Go busy={false} doing="">
          Continue
        </Go>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ V3: setting it up

const TOOLS: { tool: ServerTool; name: string; program: string; how: string }[] = [
  { tool: "claude", name: "Claude", program: "Claude Code", how: "Opens your browser. The sign-in stays on the server." },
  { tool: "codex", name: "Codex", program: "Codex", how: "With your ChatGPT account." },
  { tool: "agy", name: "Gemini", program: "Antigravity", how: "With your Google account." },
];
const listed = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

type StepState = "done" | "doing" | "todo" | "failed";
function Step({ state, title, sub, action }: { state: StepState; title: string; sub: string; action?: ReactNode }) {
  return (
    <div className="server-step" data-state={state}>
      {state === "doing" ? <Spinner /> : <Icon name={state === "done" ? "circle-check" : state === "failed" ? "triangle-alert" : "circle-dashed"} label={{ done: "Done", failed: "Didn’t work", todo: "Not done", doing: "" }[state]} />}
      <span className="text">
        <span className="t">{title}</span>
        <span className="s-detail">{sub}</span>
      </span>
      {action}
    </div>
  );
}

function Setup({ s }: { s: ServerInfo }) {
  const [signing, setSigning] = useState<ServerTool | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const live = useRef(true);
  const start = useCallback(async () => {
    setBusy(true);
    setError(null);
    const r = await api.server.setup(s.id).catch(NO);
    if (!live.current) return;
    setBusy(false);
    if (r.ok) return;
    const sheet = sheetFor(r, useStore.getState().servers?.find((x) => x.id === s.id), { kind: "setup", id: s.id });
    if (sheet) show(sheet);
    else if ("err" in r) setError(r.err);
  }, [s.id]);
  useEffect(() => {
    live.current = true;
    void start();
    return () => void (live.current = false);
  }, [start]);
  if (signing) return <SignIn s={s} what={TOOLS.find((t) => t.tool === signing)!} back={() => setSigning(null)} />;
  const on = s.state === "on";
  const installing = s.setup.step === "tools";
  const failed = TOOLS.filter((t) => s.setup.failed[t.tool]);
  const missing = TOOLS.filter((t) => !s.tools?.[t.tool]);
  const signedIn = s.setup.signedIn;
  const next = TOOLS.find((t) => s.tools?.[t.tool] && !signedIn?.[t.tool]?.in)?.tool;
  const any = TOOLS.some((t) => signedIn?.[t.tool]?.in);
  const again = (
    <Button disabled={busy} onClick={() => void start()}>
      Try again
    </Button>
  );
  return (
    <Dialog title={any ? `${s.name} is ready` : `Setting up ${s.name}`} why="Pigeon keeps its parts in one folder on the server, ~/.pigeon-server. It needs no admin rights. Sign in to the ones you use." close={() => show(null)}>
      <div className="server-steps">
        <Step state={on ? "done" : error ? "failed" : "doing"} title={on || !error ? (on ? "Connected" : "Connecting") : "Not connected"} sub={on && s.os ? `${s.os}, as ${s.user}` : (error ?? s.address)} action={!on && error ? again : undefined} />
        <Step
          state={installing ? "doing" : failed.length ? "failed" : on && !missing.length ? "done" : "todo"}
          title="Claude Code, Codex and Antigravity"
          sub={installing ? "Installing. This can take a minute." : failed.length ? `${listed(failed.map((t) => t.program))} couldn’t be installed. ${s.setup.failed[failed[0].tool]}` : missing.length ? "Not installed yet" : "Installed"}
          action={failed.length && !installing && on ? again : undefined}
        />
        <Step state={on ? "done" : "todo"} title="Pigeon’s helper" sub={`Keeps chats going when this ${pcWord()} is off or offline`} />
        {TOOLS.map((t) => {
          const now = signedIn?.[t.tool];
          return (
            <Step
              key={t.tool}
              state={now?.in ? "done" : "todo"}
              title={t.name}
              sub={now?.in ? (now.who ? `Signed in as ${now.who}` : "Signed in") : t.how}
              action={
                now?.in ? undefined : (
                  <Button kind={t.tool === next && !any ? "primary" : "secondary"} aria-label={`Sign in to ${t.name}`} disabled={!on || !s.tools?.[t.tool] || installing} onClick={() => setSigning(t.tool)}>
                    Sign in
                  </Button>
                )
              }
            />
          );
        })}
      </div>
      <div className="s-actions-row">
        <Button kind="plain" onClick={() => show(null)}>
          {any ? "Done" : "Finish later"}
        </Button>
        {any && (
          <Button kind="primary" disabled={!on} onClick={() => show({ kind: "folder", id: s.id })}>
            Open a folder…
          </Button>
        )}
      </div>
    </Dialog>
  );
}

/** One company's sign-in on the server: its page opens here; a code goes one way or the other. */
function SignIn({ s, what, back }: { s: ServerInfo; what: (typeof TOOLS)[number]; back: () => void }) {
  const [page, setPage] = useState<{ url: string; code?: string } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const done = useRef(back);
  done.current = back;
  useEffect(() => {
    let live = true;
    let started = false;
    setPage(null);
    setCode("");
    setError(null);
    const off = api.on("server-signed-in", (r) => {
      if (!live || r.id !== s.id || r.tool !== what.tool) return;
      if (r.ok) done.current();
      // (One that ended before this one began says nothing about it.)
      else if (started) setError((e) => e ?? "The sign-in didn’t finish. Start it again.");
    });
    void api.server
      .signIn(s.id, what.tool)
      .catch((e) => ({ ok: false, err: errorText(e) }) as { ok: boolean; err?: string; url?: string; code?: string })
      .then((r) => {
        if (!live) return void (r.ok && api.server.signInCancel(s.id, what.tool));
        if (!r.ok || !r.url) return setError(r.err ?? "The sign-in didn’t start.");
        started = true;
        setPage({ url: r.url, code: r.code });
      });
    return () => {
      live = false;
      off();
    };
  }, [s.id, what.tool, attempt]);
  const cancel = () => {
    void api.server.signInCancel(s.id, what.tool);
    back();
  };
  const submit = async () => {
    if (error) return setAttempt((a) => a + 1);
    if (!code.trim() || checking) return;
    setChecking(true);
    const r = await api.server.signInCode(s.id, what.tool, code).catch((e) => ({ ok: false, err: errorText(e) }));
    setChecking(false);
    // (In: "server-signed-in" goes back to the list, with who it is.)
    if (!r.ok) setError(r.err ?? "That didn’t work. Start the sign-in again.");
  };
  const open = page && (
    <button type="button" className="server-link" onClick={() => void api.app.openExternal(page.url)}>
      Open the page again
    </button>
  );
  return (
    <Dialog
      key={what.tool}
      title={`Sign in to ${what.name} on ${s.name}`}
      why={error ? undefined : !page ? "Opening the sign-in page in your browser…" : page.code ? <>Type this code on the page that opened in your browser. {open}</> : <>Sign in on the page that opened in your browser. It ends with a code: paste it here. {open}</>}
      close={cancel}
      onSubmit={() => void submit()}
    >
      <Problem text={error} />
      {!error && page?.code && (
        <div className="server-code">
          <code className="selectable">{page.code}</code>
          <Button icon="copy" onClick={() => void navigator.clipboard.writeText(page.code!).then(() => useStore.getState().toast({ text: "Code copied", icon: "check" }))}>
            Copy
          </Button>
        </div>
      )}
      {!error && page && !page.code && <Field label="Code" autoFocus value={code} disabled={checking} maxLength={4000} onChange={(e) => setCode(e.target.value)} />}
      <div className="s-actions-row">
        <Button kind="plain" onClick={cancel}>
          Cancel
        </Button>
        {error ? (
          <Go busy={false} doing="">
            Start again
          </Go>
        ) : (
          <Go busy={!page || !!page.code || checking} disabled={!code.trim()} doing={!page ? "Opening…" : page.code ? "Waiting for you…" : "Signing in…"}>
            Sign in
          </Go>
        )}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ V4: a folder on it

const join = (dir: string, name: string) => (dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`);

function Folders({ s }: { s: ServerInfo }) {
  const [at, setAt] = useState<Extract<ServerFolders, { ok: true }> | null>(null);
  const [path, setPath] = useState("");
  const [picked, setPicked] = useState(-1);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const field = useId();
  const load = useCallback(
    async (p: string) => {
      const n = ++asked.current;
      setBusy(true);
      const r = await api.server.folders(s.id, p).catch((e) => ({ ok: false as const, err: errorText(e) }));
      if (n !== asked.current) return;
      setBusy(false);
      if (!r.ok) return setError(r.err);
      setError(null);
      setAt(r);
      setPath(r.path);
      setPicked(-1);
    },
    [s.id],
  );
  useEffect(() => {
    void load("");
    return () => void asked.current++;
  }, [load]);
  // Rows: up (when there is one), then the folders.
  const rows = [...(at?.up ? [{ up: true, path: at.up, name: `Up to ${at.upShown ?? at.up}`, git: false }] : []), ...(at?.folders ?? []).map((f) => ({ up: false, path: join(at!.path, f.name), name: f.name, git: f.git }))];
  useEffect(() => {
    void list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [picked]);
  const pick = (i: number) => {
    const r = rows[i];
    if (!r) return;
    setPicked(i);
    setError(null);
    if (!r.up) setPath(r.path);
    else if (at) setPath(at.path);
  };
  const open = async () => {
    if (busy || !path.trim()) return;
    setBusy(true);
    const r = await api.server.openFolder(s.id, path.trim()).catch((e) => ({ ok: false as const, err: errorText(e), id: undefined }));
    setBusy(false);
    if (!r.ok || !r.id) return setError(r.err ?? "It couldn’t be opened.");
    show(null);
    await useStore.getState().openProject(r.id, null);
  };
  const typed = !!at && path.trim() !== at.path && !rows.some((r) => r.path === path.trim());
  return (
    <Dialog title={`Open a folder on ${s.name}`} why="Chats in this project work with the files there." close={() => show(null)} onSubmit={() => void open()} className="server-folders-sheet">
      <div className="s-field">
        <label className="s-label" htmlFor={field}>
          Folder
        </label>
        <input
          id={field}
          autoFocus
          spellCheck={false}
          autoComplete="off"
          value={path}
          maxLength={4000}
          aria-invalid={!!error}
          onChange={(e) => {
            setPath(e.target.value);
            setPicked(-1);
            setError(null);
          }}
          onKeyDown={(e) => {
            // A path typed here is looked at first; Enter again opens it.
            if (e.key === "Enter" && typed) {
              e.preventDefault();
              void load(path.trim());
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              list.current?.focus();
              if (picked < 0) pick(0);
            }
          }}
        />
        {error && (
          <span className="s-detail" role="alert" data-error>
            {error}
          </span>
        )}
      </div>
      <div
        className="server-folders scroll"
        role="listbox"
        aria-label={at ? `Folders in ${at.path}` : "Folders"}
        aria-busy={busy}
        aria-activedescendant={picked >= 0 ? `${field}-${picked}` : undefined}
        tabIndex={0}
        ref={list}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            pick(Math.max(0, Math.min(rows.length - 1, picked + (e.key === "ArrowDown" ? 1 : -1))));
          } else if (e.key === "ArrowRight" && rows[picked]) {
            e.preventDefault();
            void load(rows[picked].path);
          } else if ((e.key === "ArrowLeft" || e.key === "Backspace") && at?.up) {
            e.preventDefault();
            void load(at.up);
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (rows[picked]?.up) void load(rows[picked].path);
            else void open();
          }
        }}
      >
        {!at && busy && (
          <div className="server-folder quiet">
            <Spinner /> <span>Looking…</span>
          </div>
        )}
        {at && !rows.some((r) => !r.up) && <div className="server-folder quiet none">No folders in here</div>}
        {rows.map((r, i) => (
          <div key={r.path} id={`${field}-${i}`} role="option" aria-selected={picked === i} className={`server-folder${r.up ? " quiet" : ""}`} title={r.up ? undefined : "Click to choose it, double-click to look inside"} onClick={() => (r.up ? void load(r.path) : pick(i))} onDoubleClick={() => !r.up && void load(r.path)}>
            <Icon name={r.up ? "arrow-up" : "folder"} />
            <span className="ellipsis">{r.name}</span>
            {r.git && <span className="git">Git</span>}
          </div>
        ))}
      </div>
      <div className="s-actions-row">
        <Button kind="plain" onClick={() => show(null)}>
          Cancel
        </Button>
        <button type="submit" className="btn btn-primary" disabled={!path.trim() || busy}>
          Open
        </button>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ its menu, and taking it out

function Remove({ s }: { s: ServerInfo }) {
  return (
    <ConfirmSheet
      c={{
        title: `Remove ${s.name} from Pigeon?`,
        why: "Its chats stay in the list, and you can go on with them when you connect it again. What Pigeon is running there stops.",
        box: "Your files on the server aren’t touched. Pigeon’s own folder there, ~/.pigeon-server, stays until you delete it.",
        confirm: "Remove",
        keep: "Keep it",
      }}
      close={(yes) => {
        show(null);
        if (!yes) return;
        const st = useStore.getState();
        if (st.scope.kind === "device" && st.scope.name === s.name) st.setScope({ kind: "all" });
        void api.server.remove(s.id).then(() => st.toast({ text: `${s.name} is no longer in Pigeon`, icon: "check" }));
      }}
    />
  );
}

export function ServerMenu() {
  const menu = useStore((s) => s.serverMenu);
  const server = useStore((s) => (s.serverMenu ? s.servers?.find((x) => x.id === s.serverMenu!.id) : undefined));
  if (!menu || !server) return null;
  const { id } = server;
  const items: MenuItem[] = [
    ...(server.state === "on" ? [] : [{ icon: "refresh-cw", title: "Connect", run: () => void connectServer(id) }]),
    { icon: "folder-open", title: "Open a folder…", run: () => openServerFolder(server) },
    { icon: "settings", title: "Set-up and sign-ins…", run: () => show({ kind: "setup", id }) },
    { icon: "x", title: "Remove…", destructive: true, run: () => show({ kind: "remove", id }) },
  ];
  return <PopMenu label={server.name} items={items} x={menu.x} y={menu.y} close={() => useStore.setState({ serverMenu: null })} />;
}

export function openServerFolder(s: ServerInfo) {
  if (s.state === "on") show({ kind: "folder", id: s.id });
  else void connectServer(s.id, { kind: "folder", id: s.id });
}

// ------------------------------------------------------------------ V7: it can't be reached

/** Not at once: most breaks are over before you'd read about them. */
const QUIET_MS = 4000;

/** Above the message box of a chat on a server (by the server's name), while something is in the way. */
export function ServerBanner({ name, model }: { name: string | null | undefined; model: string | null }) {
  const servers = useStore((s) => s.servers);
  const s = servers?.find((x) => x.name === name);
  const [trying, setTrying] = useState(false);
  const [, tick] = useState(0);
  const quiet = s?.lostAt ? Date.parse(s.lostAt) + QUIET_MS - Date.now() : 0;
  useEffect(() => {
    if (quiet <= 0) return;
    const t = window.setTimeout(() => tick((n) => n + 1), quiet + 20);
    return () => window.clearTimeout(t);
  }, [quiet > 0, s?.lostAt]);
  // (The phone isn't told about servers.)
  if (!name || !servers) return null;
  const who = ENGINE_OF[companyFor(model)];
  const line = (title: string, sub: string, button: string | null, run: () => Promise<void> | void) => (
    <div className="banner server-banner" role="status">
      <Icon name="triangle-alert" />
      <div className="text">
        <span className="title">{title}</span>
        <span className="sub">{sub}</span>
      </div>
      {button && (
        <Button
          kind="plain"
          disabled={trying}
          onClick={() => {
            setTrying(true);
            void Promise.resolve(run()).finally(() => setTrying(false));
          }}
        >
          {trying ? "Trying…" : button}
        </Button>
      )}
    </div>
  );
  if (!s) return line(`${name} is no longer in Pigeon`, "This chat’s folder is there. Connect it again to carry on.", "Connect it", () => show({ kind: "connect", name }));
  if (s.state === "on") return null;
  const connect = () => connectServer(s.id);
  if (s.needs === "changed") return line(`${s.name} may not be your server`, s.err ?? "", null, connect);
  if (s.needs === "confirm") return line(`Check that ${s.name} is your server`, s.err ?? "", "Check", connect);
  if (s.needs) return line(`${s.name} needs you to sign in`, s.auth === "password" ? "Pigeon asks for the password again." : (s.err ?? ""), "Sign in", connect);
  if (quiet > 0) return null;
  if (s.state === "connecting" && !s.lostAt) return null;
  if (!s.lostAt) return line(`${s.name} isn’t connected`, s.err ?? "Connect it to carry on.", "Connect", connect);
  return line(`Can’t reach ${s.name}`, `${who} keeps working there if it’s on. Trying again every few seconds.`, "Try now", connect);
}

