// The card for an app somebody asked for and that isn't there yet, or not any more: over a chat's
// message box (Figma D2), and under what Percy said (D3). Connecting it is the same everywhere.

import { useEffect, useState, type ReactNode } from "react";
import type { AppOffer, ChatAsk } from "../../shared/connections";
import type { SiteOffer } from "../../percy/browser";
import { AppTile, SiteTile } from "../components/AppTile";
import { Icon } from "../components/Icon";
import { Button } from "../components/controls";
import { api } from "../lib/api";
import { slots } from "../lib/slots";
import { useStore } from "../lib/store";
import { ConnectApp, useApps } from "./settings/Apps";

/** Opens its sign-in, or the sheet that connects it. */
function useConnect(app: AppOffer) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; wrong: boolean } | null>(null);
  const go = () => {
    if (!app.signIn || slots.connectApp) return setOpen(true);
    setBusy(true);
    setSaid(null);
    void api.connections
      .signIn(app.signIn)
      .then((r) => setSaid(r.ok ? { text: r.waiting ? "Finish in your browser" : "Connected", wrong: false } : { text: r.err, wrong: true }), () => setSaid({ text: "It couldn’t be opened. Try again.", wrong: true }))
      .finally(() => setBusy(false));
  };
  const Other = slots.connectApp;
  const sheet: ReactNode = !open ? null : Other ? (
    <Other app={app} close={() => setOpen(false)} />
  ) : (
    <ConnectApp f={{ id: app.id, title: app.title, about: app.about, logo: null, by: "app", from: null, keys: [] }} plain close={() => setOpen(false)} />
  );
  return { go, busy, said, sheet };
}
function useLogo(app: AppOffer) {
  const [logo, setLogo] = useState<string | null>(null);
  useEffect(() => {
    if (app.id.startsWith("r:")) void api.connections.logo(app.id).then(setLogo, () => {});
  }, [app.id]);
  return logo;
}

function useAsk(chat: string): AppOffer | null {
  const [asks, setAsks] = useState<ChatAsk[]>([]);
  useEffect(() => {
    let live = true;
    let n = 0;
    const load = () => {
      const mine = ++n;
      // (An older PC has none of this for a phone.)
      void Promise.resolve().then(() => api.connections.asks()).then((x) => live && mine === n && setAsks(x), () => {});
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
  return asks.find((a) => a.chat === chat)?.app ?? null;
}

export function ChatAppCard({ chat, who }: { chat: string; who: string }) {
  const app = useAsk(chat);
  return app ? <ChatCard key={`${chat} ${app.id}`} chat={chat} who={who} app={app} /> : null;
}
function ChatCard({ chat, who, app }: { chat: string; who: string; app: AppOffer }) {
  const { go, busy, said, sheet } = useConnect(app);
  const logo = useLogo(app);
  const title = app.signIn ? `${app.title} needs you to sign in` : `${app.title} isn’t connected`;
  return (
    <div className="banner app-ask" role="group" aria-label={title}>
      <AppTile name={app.title} logo={logo} />
      <div className="text">
        <span className="title">{title}</span>
        <span className={said?.wrong ? "sub wrong" : "sub"} role={said ? "status" : undefined}>{said?.text ?? `Sign in once and every model can use it. Then ${who} carries on.`}</span>
      </div>
      <Button kind="plain" onClick={() => void api.connections.notNow(chat).catch(() => {})}>Not now</Button>
      <Button kind="primary" disabled={busy} onClick={go}>{app.signIn ? "Sign in" : "Connect"}</Button>
      {sheet}
    </div>
  );
}

/** A website he isn't signed in to: you do it yourself, in Pigeon's browser beside his chat (Figma "Percy: sign in to a website"). */
export function PercySiteCard({ message, n, site }: { message: string; n: number; site: SiteOffer }) {
  const [err, setErr] = useState<string | null>(null);
  // (From another device there is no browser to open: it says where it is done.)
  const away = !!slots.here;
  const open = () => {
    setErr(null);
    void api.percy.signIn(message, n).then((r) => (r.ok ? useStore.setState({ percyBrowser: true }) : setErr(r.err ?? "It couldn’t be opened.")), () => setErr("It couldn’t be opened. Try again."));
  };
  return (
    <div className="percy-app percy-site" role="group" aria-label={site.site}>
      <SiteTile site={site.site} />
      <div className="text">
        <span className="title">{site.site}</span>
        <span className={err ? "sub wrong" : "sub"} role={err || site.opened ? "status" : undefined}>{err ?? (away ? `Sign in on ${site.pc.name}` : site.opened ? "Opened in Pigeon’s browser" : "Not signed in in Pigeon’s browser")}</span>
      </div>
      {!away && <Button className="btn-small" kind={site.opened ? "secondary" : "primary"} aria-label={site.opened ? `Open ${site.site} again` : `Sign in to ${site.site}`} onClick={open}>{site.opened ? "Open again" : "Sign in"}</Button>}
    </div>
  );
}

export function PercyAppCard({ app }: { app: AppOffer }) {
  const apps = useApps();
  const { go, busy, said, sheet } = useConnect(app);
  const logo = useLogo(app);
  const mine = apps?.find((a) => a.id === app.id || a.title === app.title || a.accounts.some((x) => x.name === app.signIn));
  const on = !!mine && (app.signIn ? mine.accounts.some((x) => x.name === app.signIn && x.state === "on") : mine.accounts.some((x) => x.state === "on"));
  return (
    <div className="percy-app" role="group" aria-label={app.title}>
      <AppTile name={app.title} logo={logo} />
      <div className="text">
        <span className="title">{app.title}</span>
        <span className={on ? "sub good" : said?.wrong || (app.signIn && !said) ? "sub wrong" : "sub"} role={said || on ? "status" : undefined}>{on ? "Connected" : (said?.text ?? (app.signIn ? "Needs you to sign in" : app.about || "Not connected"))}</span>
      </div>
      {on ? <Icon name="check" size={14} /> : <Button className="btn-small" kind={app.signIn ? "primary" : "secondary"} disabled={busy || !apps} aria-label={`${app.signIn ? "Sign in to" : "Connect"} ${app.title}`} onClick={go}>{app.signIn ? "Sign in" : "Connect"}</Button>}
      {sheet}
    </div>
  );
}
