// Settings > Connections > Apps (Figma C1 to C9): the apps every model and Percy can use. One row
// each, a page behind it, and the sheets that connect another: what is asked is the app's own
// sign-in, never which model it is for.

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AppTools, ConnectedApp, ConnectResult, FoundApp, Suggestions } from "../../../shared/connections";
import type { GuideCompany } from "../../../shared/guide";
import type { PercyState } from "../../../percy/types";
import { PercyTile } from "../Percy";
import { AppTile } from "../../components/AppTile";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { Button, Toggle } from "../../components/controls";
import { Icon } from "../../components/Icon";
import { OverAll } from "../../components/OverAll";
import { Picker } from "../../components/Picker";
import { api } from "../../lib/api";
import { pcWord } from "../../lib/platform";
import { COMPANY } from "../setup/use";
import { AddLink, Dialog, errorText, Field, Group, LinkRow, Row, SearchField, Sub, useNav } from "./parts";
import { giveBackFocus } from "../../lib/focus";

const COMPANIES: GuideCompany[] = ["chatgpt", "claude", "gemini"];

/** Your apps, kept up to date while something shows them (null: not read yet). */
export function useApps(): ConnectedApp[] | null {
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  useEffect(() => {
    let live = true;
    let asked = 0;
    const load = () => {
      const n = ++asked;
      void api.connections.list().then((x) => live && n === asked && setApps(x), () => live && setApps((a) => a ?? []));
    };
    load();
    const off = api.on("connections", load);
    window.addEventListener("focus", load);
    return () => {
      live = false;
      off();
      window.removeEventListener("focus", load);
    };
  }, []);
  return apps;
}
const failed = (e: unknown): ConnectResult => ({ ok: false, err: errorText(e) });
/** What is wrong with it, said shortly. */
const trouble = (a: { state: string; why?: string }) => (a.state === "sign-in" ? "Needs you to sign in" : (a.why ?? "It can’t be reached"));

/** At the top of the page: what stopped working, with what puts it right. */
export function NeedsYou({ apps }: { apps: ConnectedApp[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<Record<string, string>>({});
  const bad = apps.flatMap((g) => g.accounts.filter((a) => a.state !== "on").map((a) => ({ g, a })));
  // (One that is only out of reach shows in its own row; a sign-in is yours to do.)
  const mine = bad.filter((x) => x.a.state === "sign-in").slice(0, 4);
  if (!mine.length) return null;
  return (
    <Group>
      {mine.map(({ g, a }) => (
        <Row key={a.name} icon={<AppTile name={g.title} logo={g.logo} />} label={g.accounts.length > 1 ? `${g.title}, ${a.label}` : g.title} detail={<span className={said[a.name] ? undefined : "s-wrong"}>{said[a.name] ?? trouble(a)}</span>}>
          <Button
            className="btn-small"
            kind="primary"
            disabled={busy === a.name}
            aria-label={`Sign in to ${g.title}`}
            onClick={() => {
              setBusy(a.name);
              void api.connections
                .signIn(a.name)
                .catch(failed)
                .then((r) => setSaid((s) => ({ ...s, [a.name]: r.ok ? (r.waiting ? "Finish in your browser" : "Connected") : r.err })))
                .finally(() => setBusy(null));
            }}
          >
            Sign in
          </Button>
        </Row>
      ))}
    </Group>
  );
}

export function AppsGroup({ apps, open }: { apps: ConnectedApp[] | null; open: (id: string) => void }) {
  const [adding, setAdding] = useState(false);
  const [suggested, setSuggested] = useState<Suggestions | null>(null);
  const [connecting, setConnecting] = useState<FoundApp | null>(null);
  const none = apps?.length === 0;
  useEffect(() => {
    if (none) void api.connections.suggestions().then(setSuggested, () => {});
  }, [none]);
  const note = "Every model and Percy can use every app. They come with you to your other PCs.";
  return (
    <>
      {none ? (
        <Group title="Popular apps" action={<button type="button" className="s-add" onClick={() => setAdding(true)}>See all</button>} note={note}>
          {(suggested?.popular ?? []).slice(0, 4).map((f) => <FoundRow key={f.id} f={f} connect={() => setConnecting(f)} />)}
          {!suggested && <Row label={<span className="s-none">Looking…</span>} />}
        </Group>
      ) : (
        <Group title="Apps" action={<AddLink onClick={() => setAdding(true)}>Add app</AddLink>} note={note}>
          {(apps ?? []).map((a) => (
            <LinkRow key={a.id} icon={<AppTile name={a.title} logo={a.logo} />} label={a.title} detail={a.state === "on" ? a.detail : <span className="s-wrong">{a.accounts.length > 1 ? a.detail : trouble(a.accounts[0])}</span>} onClick={() => open(a.id)} />
          ))}
          {!apps && <Row label={<span className="s-none">Looking…</span>} />}
        </Group>
      )}
      {adding && <AddApp close={() => setAdding(false)} />}
      {connecting && <ConnectApp f={connecting} close={() => setConnecting(null)} />}
    </>
  );
}

export function FoundRow({ f, connect, done }: { f: FoundApp; connect: () => void; done?: boolean }) {
  const [logo, setLogo] = useState(f.logo);
  useEffect(() => {
    if (f.id.startsWith("r:")) void api.connections.logo(f.id).then(setLogo, () => {});
  }, [f.id]);
  return (
    <Row icon={<AppTile name={f.title} logo={logo} />} label={f.title} detail={done ? <span className="s-good">Connected</span> : <span className="s-one" title={f.about || undefined}>{f.by === "community" || f.from ? `By ${f.from}` : f.about}</span>}>
      {done ? <Icon name="check" size={14} className="s-check" /> : <Button type="button" className="btn-small" aria-label={`Connect ${f.title}`} onClick={connect}>Connect</Button>}
    </Row>
  );
}

/** What was found for what you typed; nothing typed: null. */
export function useSearch(text: string): { found: FoundApp[]; offline: boolean; busy: boolean } | null {
  const [r, setR] = useState<{ q: string; found: FoundApp[]; offline: boolean } | null>(null);
  const q = text.trim();
  useEffect(() => {
    if (!q) return setR(null);
    let live = true;
    // (Once you pause, not at each letter.)
    const t = setTimeout(() => void api.connections.search(q).then((x) => live && setR({ q, ...x }), () => live && setR({ q, found: [], offline: true })), 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  return q ? { found: r?.found ?? [], offline: r?.offline ?? false, busy: r?.q !== q } : null;
}

export function AddApp({ close }: { close: () => void }) {
  const [text, setText] = useState("");
  const [suggested, setSuggested] = useState<Suggestions | null>(null);
  const [next, setNext] = useState<FoundApp | "other" | null>(null);
  const r = useSearch(text);
  useEffect(() => void api.connections.suggestions().then(setSuggested, () => setSuggested({ popular: [], count: 0 })), []);
  if (next === "other") return <SomethingElse close={close} back={() => setNext(null)} />;
  if (next) return <ConnectApp f={next} close={close} />;
  const own = r?.found.filter((f) => f.by === "app") ?? [];
  const others = r?.found.filter((f) => f.by === "community") ?? [];
  const list = (title: string, apps: FoundApp[]) =>
    apps.length > 0 && (
      <Group title={title}>
        {apps.map((f) => <FoundRow key={f.id} f={f} connect={() => setNext(f)} />)}
      </Group>
    );
  return (
    <Dialog title="Add an app" close={close} buttons={<Button type="button" onClick={close}>Close</Button>}>
      <SearchField label={`Search ${(suggested?.count || 15_000).toLocaleString("en-GB")} apps`} value={text} onChange={setText} />
      <div className="s-found" aria-busy={r?.busy || undefined}>
        {!r && list("Popular", suggested?.popular ?? [])}
        {r && list("Made by the app itself", own)}
        {r && list("Community", others)}
        {others.length > 0 && <p className="s-detail">Not made by the app itself, and not checked by Pigeon. Connect only what you trust.</p>}
        {r && !r.busy && !r.found.length && <p className="s-detail" role="status">{r.offline ? "Couldn’t search right now. Check your internet connection." : `Nothing found for “${text.trim()}”.`}</p>}
        {r && !r.busy && r.offline && r.found.length > 0 && <p className="s-detail" role="status">Only the best known apps: the rest couldn’t be searched right now.</p>}
        {(!r || (!r.busy && !others.length)) && (
          <Group>
            <LinkRow icon={<span className="app-tile"><Icon name="plug" size={14} /></span>} label="Something else" detail="Add an MCP server by its address" onClick={() => setNext("other")} />
          </Group>
        )}
      </div>
    </Dialog>
  );
}

/** A small sheet with an app's logo on top (C3, C4, C7). */
function AppSheet({ label, name, logo, close, children }: { label: string; name: string; logo?: string | null; close: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const now = useRef(close);
  now.current = close;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      now.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      giveBackFocus(before);
    };
  }, []);
  // (What the sheet asks changes in place: the keyboard goes to its first field or main button.)
  useEffect(() => (box.current?.querySelector<HTMLElement>("input, .btn-primary") ?? box.current)?.focus(), [label]);
  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !box.current) return;
    const items = [...box.current.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (!items.length || (e.shiftKey ? at > 0 : at >= 0 && at < items.length - 1)) return;
    e.preventDefault();
    items[e.shiftKey ? items.length - 1 : 0].focus();
  };
  return (
    <OverAll>
      <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
        <div className="s-dialog s-app-sheet" role="dialog" aria-modal="true" aria-label={label} ref={box} tabIndex={-1} onKeyDown={trap}>
          <AppTile name={name} logo={logo} size={48} />
          <h2>{label}</h2>
          {children}
        </div>
      </div>
    </OverAll>
  );
}

/** Connects one: says who can use it, opens its sign-in, waits, and says it's done. `account`: another account of it. `plain`: closes once it's there (a chat or Percy goes on with it). */
export function ConnectApp({ f, account, plain, close }: { f: FoundApp; account?: string; plain?: boolean; close: (connected?: boolean) => void }) {
  const [logo, setLogo] = useState(f.logo);
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; url?: string } | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const apps = useApps();
  useEffect(() => {
    if (f.id.startsWith("r:")) void api.connections.logo(f.id).then(setLogo, () => {});
  }, [f.id]);
  const there = waiting ? apps?.flatMap((g) => g.accounts).find((a) => a.name === waiting) : undefined;
  useEffect(() => {
    if (waiting && there?.state === "on") (setName(waiting), setWaiting(null));
  }, [waiting, there?.state]);
  const go = () => {
    setBusy(true);
    setError(null);
    void api.connections
      .connect(f.id, { keys, account })
      .catch(failed)
      .then((r) => {
        if (!r.ok) return setError({ text: r.err, url: r.url });
        if (r.waiting) setWaiting(r.name);
        else setName(r.name);
      })
      .finally(() => setBusy(false));
  };
  const leave = () => {
    if (waiting) void api.connections.cancel(waiting).catch(() => {});
    close();
  };
  useEffect(() => {
    if (name && plain) close(true);
  }, [name]);
  if (name) return plain ? null : <Connected f={f} logo={logo} close={() => close(true)} />;
  const needsKey = f.keys.length > 0;
  return (
    <AppSheet label={`Connect ${f.title}`} name={f.title} logo={logo} close={leave}>
      <p className="s-detail">{f.by === "community" ? `Made by ${f.from}, not by the app itself, and not checked by Pigeon. Whatever your chats ask of it goes to them.` : `${needsKey ? "Do this once" : "Sign in once"}, and all of these can use it.`}</p>
      <div className="s-who">
        {COMPANIES.map((c) => (
          <span key={c}>
            <span className="app-tile"><Icon name={COMPANY[c].logo} size={14} className={COMPANY[c].logo} /></span>
            {COMPANY[c].name}
          </span>
        ))}
        <span>
          <PercyTile />
          Percy
        </span>
      </div>
      {f.keys.map((k) => (
        <Field key={k.name} secret label={k.label.replace(/^./, (c) => c.toUpperCase())} value={keys[k.name] ?? ""} onChange={(v) => (setKeys({ ...keys, [k.name]: v }), setError(null))} />
      ))}
      {error && (
        <p className="s-detail s-wrong" role="alert">
          {error.text}
          {error.url && <> <button type="button" className="s-inline" onClick={() => void navigator.clipboard.writeText(error.url!)}>Copy its address</button></>}
        </p>
      )}
      {waiting && <p className="s-detail" role="status">Waiting for you to finish in your browser…</p>}
      <div className="s-sheet-buttons">
        <Button type="button" kind="primary" disabled={busy || (needsKey && f.keys.some((k) => !keys[k.name]?.trim()))} onClick={go}>
          {busy ? "One moment…" : waiting ? "Open it again" : needsKey ? "Connect" : `Sign in to ${f.title}`}
        </Button>
        <Button type="button" kind="plain" onClick={leave}>Cancel</Button>
      </div>
      <p className="s-detail">{needsKey ? "Kept encrypted. No model ever sees it." : "Opens in your browser. Pigeon never sees your password."}</p>
    </AppSheet>
  );
}

function Connected({ f, logo, close }: { f: FoundApp; logo: string | null; close: () => void }) {
  const [ask, setAsk] = useState<string[]>([]);
  useEffect(() => void api.connections.ideas(f.id).then(setAsk, () => {}), [f.id]);
  return (
    <AppSheet label={`${f.title} is connected`} name={f.title} logo={logo} close={close}>
      <p className="s-detail">Ask for it in any chat, in your own words.</p>
      {ask.length > 0 && (
        <div className="s-card s-try">
          {ask.map((t) => (
            <Row key={t} label={<span className="s-wrap">{`“${t}”`}</span>}>
              <Button type="button" className="btn-small" aria-label={`Try “${t}”`} onClick={() => (close(), void api.connections.tryIt(t))}>Try it</Button>
            </Row>
          ))}
        </div>
      )}
      <div className="s-sheet-buttons">
        <Button type="button" kind="primary" onClick={close}>Done</Button>
      </div>
    </AppSheet>
  );
}

function SomethingElse({ close, back }: { close: () => void; back: () => void }) {
  const [what, setWhat] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = () => {
    if (busy || !what.trim() || !name.trim()) return;
    setBusy(true);
    setError(null);
    void api.connections
      .other(what, name)
      .catch(failed)
      .then((r) => (r.ok ? close() : setError(r.err)))
      .finally(() => setBusy(false));
  };
  return (
    <Dialog
      title="Add something else"
      busy={busy}
      close={close}
      onSubmit={add}
      buttons={
        <>
          <Button type="button" disabled={busy} onClick={back}>Back</Button>
          <Button type="submit" kind="primary" disabled={busy || !what.trim() || !name.trim()}>{busy ? "Trying it…" : "Add"}</Button>
        </>
      }
    >
      <Field label="Address or command" value={what} placeholder="https://mcp.example.com or npx my-server" invalid={!!error} onChange={(v) => (setWhat(v), setError(null))} />
      <Field label="Name" value={name} placeholder="What you’ll call it" onChange={(v) => (setName(v.slice(0, 40)), setError(null))} />
      {error && <p className="s-detail s-wrong" role="alert">{error}</p>}
      <p className="s-detail">Paste what the app’s instructions give you. Only add ones you trust: they can see what your chats send them.</p>
    </Dialog>
  );
}

// ------------------------------------------------------------------ one app (C5, C6)

const USE = [{ value: "same", label: "Use" }, { value: "look", label: "Asks first" }, { value: "never", label: "Never" }];
const USE_SAID: Record<string, string> = { same: "As he does everything else.", look: "Reads by himself, and asks before he changes anything.", never: "He doesn’t look at it." };

export function AppPage({ app, percy, all }: { app: ConnectedApp; percy: PercyState | null; all: () => void }) {
  const nav = useNav();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [removing, setRemoving] = useState<{ name: string; label: string }[] | null>(null);
  const [another, setAnother] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const names = app.accounts.map((a) => a.name);
  const several = app.accounts.length > 1;
  const run = (key: string, p: Promise<unknown>) => {
    setBusy(key);
    setError(null);
    void p.then((r) => {
      const x = r as ConnectResult | undefined;
      if (x && typeof x === "object" && "ok" in x && !x.ok) setError(x.err);
    }, (e) => setError(errorText(e))).finally(() => setBusy(null));
  };
  const limits = names.map((n) => percy?.bounds.apps[n]);
  const limit = limits.every((l) => l === limits[0]) ? (limits[0] ?? "same") : "look";
  const setPercy = (v: string) => run("percy", Promise.all(names.map((name) => api.percy.setBounds({ app: { name, limit: v === "same" ? null : (v as "look" | "never") } }))));
  const mine = app.accounts.filter((a) => a.mine);
  const found: FoundApp = { id: app.id, title: app.title, about: "", logo: app.logo, by: "app", from: null, keys: [] };
  return (
    <Sub title={app.title}>
      {error && <div className="s-detail s-wrong" role="alert">{error}</div>}
      <Group title={several ? "Accounts" : "Account"} action={app.more ? <AddLink onClick={() => setAnother(true)}>Add account</AddLink> : undefined}>
        {app.accounts.map((a) => (
          <Row key={a.name} icon={several ? undefined : <AppTile name={app.title} logo={app.logo} />} label={several ? a.label : a.label === app.title ? app.title : a.label} detail={a.state === "on" ? a.detail : <span className="s-wrong">{trouble(a)}</span>}>
            {a.state === "sign-in" && <Button className="btn-small" kind="primary" disabled={!!busy} aria-label={`Sign in to ${a.label}`} onClick={() => run(a.name, api.connections.signIn(a.name))}>Sign in</Button>}
            {a.state === "unavailable" && <Button className="btn-small" disabled={!!busy} aria-label={`Try ${a.label} again`} onClick={() => run(a.name, api.connections.again(a.name))}>{busy === a.name ? "Trying…" : "Try again"}</Button>}
            {several && a.mine && <Button className="btn-small" kind="plain" disabled={!!busy} aria-label={`Remove ${a.label}`} onClick={() => setRemoving([a])}>Remove</Button>}
          </Row>
        ))}
      </Group>
      <Group title="Who can use it" note="Turn a model off and it never sees it. Chats that are open now change the next time they start.">
        {COMPANIES.map((c) => (
          <Row key={c} icon={<span className="app-tile"><Icon name={COMPANY[c].logo} size={14} className={COMPANY[c].logo} /></span>} label={COMPANY[c].name}>
            <Toggle label={`${COMPANY[c].name} can use ${app.title}`} checked={!app.off.includes(c)} onChange={(on) => run(c, api.connections.setModel(names, c, on))} />
          </Row>
        ))}
        {percy?.settings.on && (
          <Row icon={<PercyTile />} label="Percy" detail={USE_SAID[limit]}>
            <Picker label={`What Percy may do in ${app.title}`} value={limit} options={USE} onChange={setPercy} />
          </Row>
        )}
      </Group>
      <Group title="More">
        <LinkRow label="What it can do" onClick={() => nav.open(`tools:${app.id}`)} />
        {mine.length === app.accounts.length && <LinkRow danger label={`Remove ${app.title}`} onClick={() => setRemoving(mine)} />}
      </Group>
      {mine.length === 0 && <div className="s-group-note">{`Pigeon found this one set up on this ${pcWord()}. To remove it, use the app or account it was added in.`}</div>}
      {removing && (
        <ConfirmSheet
          c={{ title: `Remove ${removing.length === 1 && several ? `${app.title}, ${removing[0].label}` : app.title}?`, why: "Your models and Percy can’t use it any more, on any of your PCs. Nothing in the app itself changes.", confirm: "Remove", keep: "Keep it", danger: true }}
          close={(yes) => {
            const gone = removing;
            setRemoving(null);
            if (!yes) return;
            run("remove", Promise.all(gone.map((a) => api.connections.remove(a.name))));
            if (gone.length === app.accounts.length) all();
          }}
        />
      )}
      {another && <NameAccount title={app.title} close={(n) => (setAnother(false), n && setAdding(n))} />}
      {adding && <ConnectApp f={found} account={adding} close={() => setAdding(null)} />}
    </Sub>
  );
}

function NameAccount({ title, close }: { title: string; close: (name?: string) => void }) {
  const [name, setName] = useState("");
  return (
    <Dialog title={`Another ${title} account`} close={() => close()} onSubmit={() => name.trim() && close(name.trim())} buttons={<><Button type="button" onClick={() => close()}>Cancel</Button><Button type="submit" kind="primary" disabled={!name.trim()}>Continue</Button></>}>
      <Field label="What you’ll call it" placeholder="Work" value={name} hint="So you and your models can tell them apart." onChange={(v) => setName(v.slice(0, 40))} />
    </Dialog>
  );
}

export function ToolsPage({ app }: { app: ConnectedApp }) {
  const [tools, setTools] = useState<AppTools[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const first = app.accounts.find((a) => a.state === "on") ?? app.accounts[0];
  useEffect(() => void api.connections.tools(first.name).then(setTools, (e) => setError(errorText(e))), [first.name]);
  const words = (n: string) => n.replace(/^.*[./:]/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
  const list = (title: string, some: AppTools[]) =>
    some.length > 0 && (
      <Group title={title}>
        {some.map((t) => <Row key={t.name} label={words(t.name)} detail={/^\(/.test(t.about) ? undefined : t.about || undefined} />)}
      </Group>
    );
  return (
    <Sub title="What it can do" back={`app:${app.id}`}>
      {error && <div className="s-detail s-wrong" role="alert">{error}</div>}
      {!tools && !error && <div className="s-detail" role="status">Asking {app.title}…</div>}
      {tools && !tools.length && <div className="s-detail">It didn’t say.</div>}
      {tools && list("Looks things up", tools.filter((t) => t.reads))}
      {tools && list("Can change things", tools.filter((t) => !t.reads))}
    </Sub>
  );
}
