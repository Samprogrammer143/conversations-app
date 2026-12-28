// Settings > Browser (Figma G1 to G5): what models may do on websites.

import { useEffect, useState } from "react";
import type { WorkspaceInfo } from "../../../shared/types";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { Button, Toggle } from "../../components/controls";
import { Picker } from "../../components/Picker";
import { api } from "../../lib/api";
import { CONFIRMS } from "./confirms";
import { AddLink, Dialog, errorText, Field, Group, LinkRow, Row, Sub, useBrowserPreferences, useNav } from "./parts";

type Prefs = ReturnType<typeof useBrowserPreferences>;
type Google = { accounts: { email: string; name: string }[]; error?: string };

export function BrowserSettings({ workspace }: { workspace: WorkspaceInfo }) {
  const p = useBrowserPreferences(workspace);
  const nav = useNav();
  const [google, setGoogle] = useState<Google | null>(null);
  const loadGoogle = () => void api.browser.googleAccounts(workspace.id).then(setGoogle, (e) => setGoogle({ accounts: [], error: errorText(e) }));
  useEffect(() => {
    setGoogle(null);
    loadGoogle();
    // Back from signing in, in the main window: the list catches up (Google asked at most once a minute).
    let last = Date.now();
    const again = () => {
      if (Date.now() - last < 60_000) return;
      last = Date.now();
      loadGoogle();
    };
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [workspace.id]);
  if (!p.preferences) return p.error ? <div className="s-detail" role="alert">{p.error}</div> : null;
  const account = nav.sub?.startsWith("google:") ? google?.accounts.find((a) => a.email === nav.sub!.slice(7)) : undefined;
  return (
    <>
      {p.error && <div className="s-detail" role="alert">{p.error}</div>}
      {nav.sub === "asking" ? (
        <Asking p={p} />
      ) : nav.sub === "sites" ? (
        <Sites p={p} />
      ) : account ? (
        <GoogleAccount workspace={workspace} email={account.email} name={account.name} first={google!.accounts[0].email === account.email} count={google!.accounts.length} done={() => (loadGoogle(), nav.open(null))} />
      ) : (
        <Front workspace={workspace} p={p} google={google} />
      )}
    </>
  );
}

function Front({ workspace, p, google }: { workspace: WorkspaceInfo; p: Prefs; google: Google | null }) {
  const nav = useNav();
  const [error, setError] = useState<string | null>(null);
  const { saving, save } = p;
  const x = p.preferences!;
  const add = () => void api.browser.googleAdd(workspace.id).then(() => setError(null), (e) => setError(errorText(e)));
  return (
    <>
      <Group>
        <Row label="Let models use the built-in browser">
          <Toggle label="Let models use the built-in browser" checked={x.enabled} disabled={saving} onChange={(value) => void save({ setting: "enabled", value })} />
        </Row>
        <Row label="When a model starts browsing">
          <Picker label="When a model starts browsing" value={x.showForModels ? "open" : "collapsed"} disabled={saving} options={[{ value: "collapsed", label: "Stay collapsed" }, { value: "open", label: "Open beside chat" }]} onChange={(v) => void save({ setting: "showForModels", value: v === "open" })} />
        </Row>
      </Group>
      <Group title="What models may do">
        <LinkRow label="When they ask you" detail={x.noRestrictions ? "Never: No restrictions is on." : "Follows each chat’s mode. Always before paying, buying or deleting."} onClick={() => nav.open("asking")} />
        <LinkRow label="Sites" detail="Always allowed, or never opened." value={x.sites.length || "None"} onClick={() => nav.open("sites")} />
        <Row label="Sign in for models" detail="Pigeon fills in a saved password after you confirm. They never see it.">
          <Toggle label="Sign in for models" checked={x.signInForModels} disabled={saving} onChange={(value) => void save({ setting: "signInForModels", value })} />
        </Row>
        <LinkRow label="Percy" detail="Has his own limit, in his Permissions." onClick={() => nav.go("percy", "permissions")} />
      </Group>
      <Group title="Signed in to Google in the browser" action={<AddLink onClick={add}>Add account</AddLink>} note="For websites that offer Sign in with Google. Gmail and Google Calendar are in Connections.">
        {google?.accounts.map((a) => (
          <LinkRow key={a.email} label={a.email} detail={a.name || undefined} onClick={() => nav.open(`google:${a.email}`)} />
        ))}
        {google && !google.accounts.length && <Row label={<span className="s-none">No accounts yet</span>} detail="You sign in on Google’s own page. Pigeon never sees the password." />}
        {!google && <Row label={<span className="s-none">Looking…</span>} />}
      </Group>
      {(error || google?.error) && <div className="s-detail" role="alert">{error ?? google?.error}</div>}
      <Group title="Other browsers">
        <Row label="Claude in Chrome" detail="New Claude chats can use your own Chrome.">
          <Toggle label="Claude in Chrome" checked={x.chromeForClaude} disabled={saving} onChange={(value) => void save({ setting: "chromeForClaude", value })} />
        </Row>
      </Group>
    </>
  );
}

function Asking({ p }: { p: Prefs }) {
  const [ask, setAsk] = useState<"noRestrictions" | "allowScripts" | null>(null);
  const { saving, save } = p;
  const x = p.preferences!;
  const free = x.noRestrictions;
  return (
    <Sub title="When they ask you">
      <Group title="In each chat’s mode" note={free ? "No restrictions is on: none of this asks you now." : "You choose the mode in each chat, under the message box."}>
        <Row off={free} label="Ask first" detail="Asks before each click, typing, or page it opens.">
          <span className="s-value">Every action</span>
        </Row>
        <Row off={free} label="Accept edits" detail="Shows its plan and sites first. Once you approve, it acts there.">
          <span className="s-value">Once, with a plan</span>
        </Row>
        <Row off={free} label="Auto" detail="Acts on any site. Still asks before paying, buying or deleting.">
          <span className="s-value">Rarely</span>
        </Row>
      </Group>
      <Group title="Not recommended">
        <Row label="No restrictions" detail="Never asks, not even before paying, buying or deleting.">
          <Toggle label="No restrictions" checked={free} disabled={saving} onChange={(on) => (on ? setAsk("noRestrictions") : void save({ setting: "noRestrictions", value: false }))} />
        </Row>
        <Row label="Let models run scripts" detail="They can run their own code inside a page.">
          <Toggle label="Let models run scripts" checked={x.allowScripts} disabled={saving} onChange={(on) => (on ? setAsk("allowScripts") : void save({ setting: "allowScripts", value: false }))} />
        </Row>
      </Group>
      {ask && (
        <ConfirmSheet
          c={CONFIRMS[ask]}
          close={(on) => {
            setAsk(null);
            if (on) void save({ setting: ask, value: true });
          }}
        />
      )}
    </Sub>
  );
}

const bare = (origin: string) => origin.replace(/^https:\/\//, "");

function Sites({ p }: { p: Prefs }) {
  const [adding, setAdding] = useState(false);
  const { saving, save } = p;
  const sites = p.preferences!.sites;
  return (
    <Sub title="Sites">
      <Group title="Your sites" action={<AddLink onClick={() => setAdding(true)}>Add site</AddLink>} note="Allowed: models act there without asking. Blocked: never opened.">
        {sites.map((x) => (
          <Row key={x.origin} label={bare(x.origin)}>
            <Picker
              label={bare(x.origin)}
              value={x.access as string}
              disabled={saving}
              options={[{ value: "allow", label: "Allowed" }, { value: "block", label: "Blocked" }, { value: "remove", label: "Remove from the list" }]}
              onChange={(v) => void save({ site: x.origin, access: v === "remove" ? null : (v as "allow" | "block") })}
            />
          </Row>
        ))}
        {!sites.length && <Row label={<span className="s-none">None yet</span>} detail="Models follow each chat’s mode everywhere." />}
      </Group>
      {adding && <AddSite p={p} close={() => setAdding(false)} />}
    </Sub>
  );
}

function AddSite({ p, close }: { p: Prefs; close: () => void }) {
  const [address, setAddress] = useState("");
  const put = (access: "allow" | "block") => {
    const site = address.trim();
    void p.save({ site: site.includes("://") ? site : `https://${site}`, access }).then((ok) => ok && close());
  };
  const no = p.saving || !address.trim();
  // (Enter chooses nothing: allowing or blocking a site is always a button you press.)
  return (
    <Dialog
      title="Add a site"
      busy={p.saving}
      close={close}
      buttons={
        <>
          <Button type="button" kind="plain" onClick={close}>Cancel</Button>
          <Button type="button" disabled={no} onClick={() => put("block")}>Block</Button>
          <Button type="button" kind="primary" disabled={no} onClick={() => put("allow")}>Allow</Button>
        </>
      }
    >
      <Field label="Address" value={address} placeholder="example.com" onChange={setAddress} hint="Allowed: models act there without asking. Blocked: never opened." />
      {p.error && <p className="s-detail" role="alert">{p.error}</p>}
    </Dialog>
  );
}

function GoogleAccount({ workspace, email, name, first, count, done }: { workspace: WorkspaceInfo; email: string; name: string; first: boolean; count: number; done: () => void }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Sub title={email}>
      <Group>
        <Row label={name || email} detail={first ? "Used first when a site asks who you are." : "Also signed in: pick it when a site asks who you are."} />
      </Group>
      <Group note={`Signs the browser out of ${count === 1 ? "Google" : "all your Google accounts"}. Other sites stay signed in.`}>
        <LinkRow danger label="Sign out of Google" onClick={() => setAsking(true)} />
      </Group>
      {error && <div className="s-detail" role="alert">{error}</div>}
      {asking && (
        <ConfirmSheet
          c={{ title: "Sign out of Google?", why: count === 1 ? "The built-in browser signs out of this account. Other sites stay signed in." : `Google signs all ${count} accounts out together. Other sites stay signed in.`, confirm: "Sign out", keep: "Cancel", danger: true }}
          close={(yes) => {
            setAsking(false);
            if (yes) void api.browser.googleSignOut(workspace.id).then(done, (e) => setError(errorText(e)));
          }}
        />
      )}
    </Sub>
  );
}
