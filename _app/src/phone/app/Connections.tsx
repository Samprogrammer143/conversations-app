// Settings > Connections on the phone (Figma M1 to M5): your AI models and your apps, as the PC has
// them. Signing in opens on the PC, where the sign-in is kept; everything else is done from here.
import { useEffect, useRef, useState } from "react";
import type { AppOffer, AppTools, ConnectedApp, ConnectResult, FoundApp } from "../../shared/connections";
import type { GuideAccount, GuideCompany } from "../../shared/guide";
import { AppTile } from "../../renderer/components/AppTile";
import { Icon } from "../../renderer/components/Icon";
import { useSearch } from "../../renderer/features/settings/Apps";
import { COMPANY } from "../../renderer/features/setup/use";
import { api } from "../../renderer/lib/api";
import { useStore } from "../../renderer/lib/store";
import { usePhone } from "../state";
import { AskSheet, Big, Cell, Group, PageOf, PickCell, Round, Sheet, Small, Switch } from "./kit";
import { useLive } from "./live";
import { useNav } from "./nav";
import { PercyPixels } from "./Percy";

const toast = (text: string, ok = false) => useStore.getState().toast({ text, icon: ok ? "check" : "alert" });
const COMPANIES: GuideCompany[] = ["chatgpt", "claude", "gemini"];
const words = (e: unknown) => (e as Error).message || "That didn’t reach your PC. Try again.";
const failed = (e: unknown): ConnectResult => ({ ok: false, err: words(e) });
const trouble = (a: { state: string; why?: string }) => (a.state === "sign-in" ? "Needs you to sign in" : (a.why ?? "It can’t be reached"));
/** The PC this phone works on now. */
function usePc(): string {
  const { state } = usePhone();
  return state?.pcs.find((p) => p.device === state.current)?.name ?? "your PC";
}

/** Your apps (null: not heard yet; "older": that PC's Pigeon has none of this for a phone). */
export function useMyApps(): ConnectedApp[] | "older" | null {
  const [apps, setApps] = useState<ConnectedApp[] | "older" | null>(null);
  useEffect(() => {
    let live = true;
    let n = 0;
    const load = () => {
      const mine = ++n;
      void api.connections.list().then(
        (x) => live && mine === n && setApps(x),
        (e) => live && mine === n && /can't be used from a phone/.test(words(e)) && setApps("older"),
      );
    };
    load();
    const off = api.on("connections", load);
    window.addEventListener("app:resync-chat", load);
    return () => {
      live = false;
      off();
      window.removeEventListener("app:resync-chat", load);
    };
  }, []);
  return apps;
}
/** How many need you. */
export const toFix = (apps: ConnectedApp[]) => apps.flatMap((a) => a.accounts).filter((a) => a.state === "sign-in").length;

function useAccounts(): GuideAccount[] | null {
  const [list, setList] = useState<GuideAccount[] | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => void api.guide.accounts().then((x) => live && setList(x), () => {});
    load();
    window.addEventListener("app:resync-chat", load);
    return () => {
      live = false;
      window.removeEventListener("app:resync-chat", load);
    };
  }, []);
  return list;
}
const Mark = ({ c }: { c: GuideCompany }) => <Icon name={COMPANY[c].logo} size={20} className={`lead ${COMPANY[c].logo}`} />;

// ---------------------------------------------------------------- the page (M2)

export function ConnectionsPage() {
  const apps = useMyApps();
  const accounts = useAccounts();
  const pc = usePc();
  const push = useNav((s) => s.push);
  const [signIn, setSignIn] = useState<AppOffer | null>(null);
  const [adding, setAdding] = useState(false);
  const list = Array.isArray(apps) ? apps : [];
  const need = list.flatMap((g) => g.accounts.filter((a) => a.state === "sign-in").map((a) => ({ g, a }))).slice(0, 4);
  if (apps === "older")
    return (
      <PageOf title="Connections">
        <p className="ph-none">{`${pc} has an older Pigeon. Restart it there to see your connections here.`}</p>
      </PageOf>
    );
  return (
    <PageOf title="Connections" right={<Round icon="plus" label="Add an app" onClick={() => setAdding(true)} />}>
      {need.length > 0 && (
        <Group>
          {need.map(({ g, a }) => (
            <Cell
              key={a.name}
              lead={<AppTile name={g.title} logo={g.logo} />}
              title={g.accounts.length > 1 ? `${g.title}, ${a.label}` : g.title}
              sub={<span className="wrong">Needs you to sign in</span>}
              trailing={<Small label={`Sign in to ${g.title}`} onClick={() => setSignIn({ id: g.id, title: g.title, about: "", signIn: a.name })}>Sign in</Small>}
            />
          ))}
        </Group>
      )}
      <Group label="AI models" note={accounts?.some((a) => a.checked && a.state === "out") ? `You sign in to a model on ${pc}.` : undefined}>
        {accounts?.map((a) => <Cell key={a.id} lead={<Mark c={a.id} />} title={COMPANY[a.id].name} sub={a.state === "in" ? (a.email ?? "Signed in") : !a.checked ? "Looking…" : a.state === "out" ? "Not signed in" : "Couldn’t be checked just now"} />) ?? <Cell title="Looking…" quiet />}
      </Group>
      <Group label="Apps" note={list.length ? undefined : apps ? "Connect one, and every model and Percy can use it." : undefined}>
        {list.map((a) => (
          <Cell key={a.id} lead={<AppTile name={a.title} logo={a.logo} />} title={a.title} sub={a.state === "on" ? a.detail : <span className="wrong">{a.accounts.length > 1 ? a.detail : trouble(a.accounts[0])}</span>} end="go" onClick={() => push({ k: "connection", id: a.id })} />
        ))}
        {!apps && <Cell title="Looking…" quiet />}
        {apps && !list.length && <Cell icon="plus" title="Add an app" onClick={() => setAdding(true)} />}
      </Group>
      {signIn && <ConnectSheet app={signIn} close={() => setSignIn(null)} />}
      {adding && <AddSheet close={() => setAdding(false)} />}
    </PageOf>
  );
}

// ---------------------------------------------------------------- one app (M3)

const USE = [
  { value: "same", label: "Use", hint: "As he does everything else." },
  { value: "look", label: "Asks first", hint: "Reads by himself, and asks before he changes anything." },
  { value: "never", label: "Never", hint: "He doesn’t look at it." },
];

export function ConnectionPage({ id }: { id: string }) {
  const apps = useMyApps();
  const pop = useNav((s) => s.pop);
  const app = Array.isArray(apps) ? apps.find((a) => a.id === id) : undefined;
  // (Removed, here or on a PC: back to the list.)
  const was = useRef(false);
  useEffect(() => {
    if (app) was.current = true;
    else if (was.current && apps) pop();
  }, [app, apps]);
  if (!app)
    return (
      <PageOf title="App">
        <p className="ph-none">{apps ? "It isn’t connected any more." : "Looking…"}</p>
      </PageOf>
    );
  return <One app={app} />;
}
function One({ app }: { app: ConnectedApp }) {
  const percy = useLive((x) => x.percy);
  const push = useNav((s) => s.push);
  const [busy, setBusy] = useState<string | null>(null);
  const [removing, setRemoving] = useState<{ name: string; label: string }[] | null>(null);
  const [signIn, setSignIn] = useState<string | null>(null);
  // (What you switched shows at once; the PC's answer settles it.)
  const [off, setOff] = useState(app.off);
  useEffect(() => setOff(app.off), [app.off.join()]);
  const names = app.accounts.map((a) => a.name);
  const several = app.accounts.length > 1;
  const mine = app.accounts.filter((a) => a.mine);
  const run = (key: string, p: Promise<unknown>, undo?: () => void) => {
    setBusy(key);
    void p.catch((e) => (undo?.(), toast(words(e)))).finally(() => setBusy(null));
  };
  const allow = (c: GuideCompany, on: boolean) => {
    const before = off;
    setOff(on ? off.filter((x) => x !== c) : [...off, c]);
    run(c, api.connections.setModel(names, c, on), () => setOff(before));
  };
  const limits = names.map((n) => (percy && Object.hasOwn(percy.bounds.apps, n) ? percy.bounds.apps[n] : undefined));
  const limit = limits.every((l) => l === limits[0]) ? (limits[0] ?? "same") : "look";
  return (
    <PageOf title={app.title}>
      <Group label={several ? "Accounts" : "Account"}>
        {app.accounts.map((a) => (
          <Cell
            key={a.name}
            lead={<AppTile name={app.title} logo={app.logo} />}
            title={a.label}
            sub={a.state === "on" ? a.detail : <span className="wrong">{trouble(a)}</span>}
            trailing={
              a.state === "sign-in" ? (
                <Small label={`Sign in to ${a.label}`} onClick={() => setSignIn(a.name)}>Sign in</Small>
              ) : a.state === "unavailable" ? (
                <Small label={`Try ${a.label} again`} disabled={!!busy} onClick={() => run(a.name, api.connections.again(a.name))}>{busy === a.name ? "Trying…" : "Try again"}</Small>
              ) : several && a.mine ? (
                <Small label={`Remove ${a.label}`} disabled={!!busy} onClick={() => setRemoving([a])}>Remove</Small>
              ) : undefined
            }
          />
        ))}
      </Group>
      <Group label="Who can use it">
        {COMPANIES.map((c) => (
          <Cell key={c} lead={<Mark c={c} />} title={COMPANY[c].name} trailing={<Switch label={`${COMPANY[c].name} can use ${app.title}`} on={!off.includes(c)} disabled={busy === c} onChange={(on) => allow(c, on)} />} />
        ))}
        {percy?.settings.on && (
          <PickCell
            lead={<span className="lead"><PercyPixels size={1.25} /></span>}
            title="Percy"
            sheet={`Percy and ${app.title}`}
            value={limit as string}
            options={USE}
            onPick={(v) => run("percy", Promise.all(names.map((name) => api.percy.setBounds({ app: { name, limit: v === "same" ? null : (v as "look" | "never") } }))).then((all) => {
              if (all.some((ok) => !ok)) throw new Error("That couldn’t be saved");
            }))}
          />
        )}
      </Group>
      <Group>
        <Cell title="What it can do" end="go" onClick={() => push({ k: "connection-tools", id: app.id })} />
      </Group>
      {mine.length === app.accounts.length ? (
        <Group>
          <Cell icon="x" title={busy === "remove" ? "Removing…" : `Remove ${app.title}`} danger disabled={!!busy} onClick={() => setRemoving(mine)} />
        </Group>
      ) : (
        !mine.length && <p className="ph-none">It was set up outside Pigeon. To remove it, use the app or account it was added in.</p>
      )}
      {removing && (
        <AskSheet
          title={`Remove ${removing.length === 1 && several ? `${app.title}, ${removing[0].label}` : app.title}?`}
          why="Your models and Percy can’t use it any more, on any of your PCs. Nothing in the app itself changes."
          yes="Remove"
          no="Keep it"
          onYes={() => run("remove", Promise.all(removing.map((a) => api.connections.remove(a.name))))}
          onClose={() => setRemoving(null)}
        />
      )}
      {signIn && <ConnectSheet app={{ id: app.id, title: app.title, about: "", signIn }} close={() => setSignIn(null)} />}
    </PageOf>
  );
}

export function ConnectionTools({ id }: { id: string }) {
  const apps = useMyApps();
  const app = Array.isArray(apps) ? apps.find((a) => a.id === id) : undefined;
  const first = app && (app.accounts.find((a) => a.state === "on") ?? app.accounts[0]).name;
  const [tools, setTools] = useState<AppTools[] | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  useEffect(() => {
    if (first) void api.connections.tools(first).then(setTools, (e) => setWrong(words(e)));
  }, [first]);
  const said = (n: string) => n.replace(/^.*[./:]/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
  const list = (label: string, some: AppTools[]) =>
    some.length > 0 && (
      <Group label={label}>
        {some.map((t) => <Cell key={t.name} title={said(t.name)} sub={/^\(/.test(t.about) ? undefined : t.about.split("\n")[0].slice(0, 160) || undefined} />)}
      </Group>
    );
  return (
    <PageOf title="What it can do" sub={app?.title} className="wrap">
      {!tools && <p className="ph-none">{wrong ?? "Looking…"}</p>}
      {tools?.length === 0 && <p className="ph-none">It didn’t say.</p>}
      {tools && list("Looks things up", tools.filter((t) => t.reads))}
      {tools && list("Can change things", tools.filter((t) => !t.reads))}
    </PageOf>
  );
}

// ---------------------------------------------------------------- connecting one (M4)

/** Its sign-in opens on the PC; a key can be typed here. Also what a chat's card and Percy's open. */
export function ConnectSheet({ app, found, close }: { app: AppOffer; found?: FoundApp; close: () => void }) {
  const pc = usePc();
  const apps = useMyApps();
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const asks = found?.keys ?? [];
  const there = waiting && Array.isArray(apps) ? apps.flatMap((g) => g.accounts).find((a) => a.name === waiting)?.state : undefined;
  const done = () => {
    toast(`${app.title} is connected`, true);
    close();
  };
  useEffect(() => {
    if (there === "on") done();
  }, [there]);
  const go = () => {
    setBusy(true);
    setWrong(null);
    void (app.signIn ? api.connections.signIn(app.signIn) : api.connections.connect(app.id, { keys }))
      .catch(failed)
      .then((r) => (!r.ok ? setWrong(r.err) : r.waiting ? setWaiting(r.name) : done()))
      .finally(() => setBusy(false));
  };
  const why = found?.by === "community" ? `Made by ${found.from}, not by the app itself, and not checked by Pigeon. Whatever your chats ask of it goes to them.` : asks.length ? "Do this once, and every model and Percy can use it." : `It opens on ${pc}, because that’s where the sign-in is kept. Finish it there.`;
  return (
    <Sheet
      title={waiting ? `Finish on ${pc}` : `${asks.length ? "Connect" : "Sign in to"} ${app.title}`}
      icon={<Icon name={asks.length ? "lock" : "monitor"} size={18} />}
      sub={waiting ? `${app.title}’s sign-in is open there. You can close this: it’s connected once you finish.` : why}
      onClose={close}
      foot={
        waiting ? (
          <>
            <Big disabled={busy} onClick={go}>Open it again</Big>
            <Big kind="accent" onClick={close}>Done</Big>
          </>
        ) : (
          <>
            <Big onClick={close}>Not now</Big>
            <Big kind="accent" disabled={busy || asks.some((k) => !keys[k.name]?.trim())} onClick={go}>{busy ? "One moment…" : asks.length ? "Connect" : `Open on ${pc}`}</Big>
          </>
        )
      }
    >
      {!waiting &&
        asks.map((k) => (
          <label key={k.name} className="ph-field">
            <input type="password" autoComplete="off" aria-label={k.label} placeholder={k.label.replace(/^./, (c) => c.toUpperCase())} value={keys[k.name] ?? ""} onChange={(e) => (setKeys({ ...keys, [k.name]: e.target.value }), setWrong(null))} />
          </label>
        ))}
      {wrong && <p className="ph-wrong" role="alert">{wrong}</p>}
    </Sheet>
  );
}

function AddSheet({ close }: { close: () => void }) {
  const [text, setText] = useState("");
  const [popular, setPopular] = useState<FoundApp[] | null>(null);
  const [next, setNext] = useState<FoundApp | null>(null);
  const r = useSearch(text);
  useEffect(() => void api.connections.suggestions().then((s) => setPopular(s.popular), () => setPopular([])), []);
  if (next) return <ConnectSheet app={next} found={next} close={close} />;
  const list = (label: string, some: FoundApp[]) =>
    some.length > 0 && (
      <Group label={label}>
        {some.map((f) => <Found key={f.id} f={f} onClick={() => setNext(f)} />)}
      </Group>
    );
  const others = r?.found.filter((f) => f.by === "community") ?? [];
  return (
    <Sheet title="Add an app" onClose={close}>
      <div className="ph-add-app" aria-busy={r?.busy || undefined}>
        <label className="ph-find">
          <Icon name="search" size={18} />
          <input type="search" placeholder="Search apps" aria-label="Search apps" enterKeyHint="search" value={text} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} onChange={(e) => setText(e.target.value)} />
        </label>
        {!r && list("Popular", popular ?? [])}
        {r && list("Made by the app itself", r.found.filter((f) => f.by === "app"))}
        {r && list("Community", others)}
        {others.length > 0 && <p className="ph-none">Not made by the app itself, and not checked by Pigeon. Connect only what you trust.</p>}
        {(r ? !r.found.length : !popular?.length) && <p className="ph-none" role="status">{!r ? (popular ? "Search for the app you use." : "Looking…") : r.busy ? "Looking…" : r.offline ? "Couldn’t search right now. Try again in a moment." : `Nothing found for “${text.trim()}”.`}</p>}
      </div>
    </Sheet>
  );
}
function Found({ f, onClick }: { f: FoundApp; onClick: () => void }) {
  const [logo, setLogo] = useState(f.logo);
  useEffect(() => {
    if (f.id.startsWith("r:")) void api.connections.logo(f.id).then(setLogo, () => {});
  }, [f.id]);
  return <Cell lead={<AppTile name={f.title} logo={logo} />} title={f.title} sub={f.by === "community" || f.from ? `By ${f.from}` : f.about} end="go" onClick={onClick} />;
}
