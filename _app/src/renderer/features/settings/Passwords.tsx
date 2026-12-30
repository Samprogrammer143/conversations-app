// Settings > Passwords & keys (Figma H1 to H9): every secret Pigeon keeps for a workspace. A
// password is never shown, not even here: it can be replaced, used or removed.

import { useEffect, useRef, useState } from "react";
import type { PasswordImportPreview, PasswordSyncStatus, SavedLoginInfo } from "../../../shared/api";
import type { WorkspaceInfo } from "../../../shared/types";
import { ConfirmSheet, type Confirm } from "../../components/ConfirmSheet";
import { Button, Toggle } from "../../components/controls";
import { Picker } from "../../components/Picker";
import { api } from "../../lib/api";
import { plural } from "../../lib/format";
import { isMac } from "../../lib/keys";
import { pcWord } from "../../lib/platform";
import { quietSite } from "../../../shared/api";
import { CONFIRMS, keyToChats, quietSignIn } from "./confirms";
import { AddLink, Dialog, errorText, Field, Group, LinkRow, Row, SearchField, Sub, useBrowserPreferences, useNav, when } from "./parts";

type Keys = Awaited<ReturnType<typeof api.keys.list>>;
type Key = Keys["keys"][number];
type Logins = Awaited<ReturnType<typeof api.browser.passwords>>;

const FEW = 4;
/** An http site is marked: its password travels unencrypted, unlike the https one of the same name. */
const host = (origin: string) => (origin.startsWith("http://") ? `${origin.slice(7)} (not secure)` : origin.replace(/^https:\/\//, ""));
const who = (k: Key) => (k.use ? "Only Percy’s calls" : k.chats ? "Chats can use it" : "Only you");
const has = (text: string, search: string) => text.toLowerCase().includes(search.trim().toLowerCase());

export function PasswordsAndKeys({ workspace }: { workspace: WorkspaceInfo }) {
  const p = useBrowserPreferences(workspace);
  const nav = useNav();
  const [logins, setLogins] = useState<Logins | null>(null);
  const [keys, setKeys] = useState<Keys | null>(null);
  const [sync, setSync] = useState<PasswordSyncStatus | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"password" | "key" | "import" | "env" | null>(null);
  const load = () => {
    void api.browser.passwords(workspace.id).then(setLogins, () => setLogins({ available: true, logins: [], error: "The saved passwords couldn’t be read." }));
    void api.keys.list(workspace.id).then(setKeys, () => setKeys({ available: true, keys: [], error: "The saved keys couldn’t be read." }));
  };
  const loadSync = () => void api.browser.passwordSync(workspace.id).then((s) => (setSync(s), load()), () => {});
  useEffect(() => {
    load();
    loadSync();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [workspace.id]);
  // What a page said goes when you leave it, unless leaving is what it's about.
  const leave = (text: string | null, to: string | null = null) => (setSaid(text), nav.open(to));
  const act = (run: () => Promise<unknown>, done?: string | (() => void)) => {
    setError(null);
    setSaid(null);
    void run().then(
      () => {
        if (typeof done === "string") setSaid(done);
        else done?.();
        load();
      },
      (e) => setError(errorText(e)),
    );
  };
  useEffect(() => setError(null), [nav.sub]);
  if (!p.preferences || !logins || !keys) return p.error ? <div className="s-detail" role="alert">{p.error}</div> : null;
  const canPasswords = logins.available !== false;
  const canKeys = keys.available !== false;
  const login = nav.sub?.startsWith("password:") ? logins.logins.find((l) => l.id === nav.sub!.slice(9)) : undefined;
  const key = nav.sub?.startsWith("key:") ? keys.keys.find((k) => k.id === nav.sub!.slice(4)) : undefined;
  const open = (to: string) => (setSaid(null), nav.open(to));

  return (
    <>
      {p.error && <div className="s-detail" role="alert">{p.error}</div>}
      {error && <div className="s-detail" role="alert">{error}</div>}
      {/* Mounted from the start, so what happened is announced. */}
      <div className="s-detail s-said" role="status">{said ?? ""}</div>
      {login ? (
        <PasswordPage workspace={workspace} login={login} hello={logins.lock === "hello"} signIn={p.preferences.signInForModels} act={act} leave={leave} said={(t) => (setSaid(t), load())} />
      ) : key ? (
        <KeyPage workspace={workspace} k={key} helloCopy={p.preferences.helloToCopyKeys && !isMac()} act={act} leave={leave} />
      ) : nav.sub === "all" ? (
        <All logins={logins.logins} add={canPasswords ? () => setSheet("password") : undefined} open={open} />
      ) : nav.sub === "more" ? (
        <More workspace={workspace} logins={logins} canKeys={canKeys} sheet={setSheet} act={act} setSaid={setSaid} setError={setError} />
      ) : (
        <Front p={p} logins={logins} keys={keys} sync={sync} open={open} sheet={(s) => (setSaid(null), setSheet(s))} reload={load} />
      )}
      {sheet === "password" && <AddPassword workspace={workspace} close={(done) => (setSheet(null), done && (setSaid(done), load()))} />}
      {sheet === "key" && <AddKey workspace={workspace} saved={keys.keys.map((k) => k.name)} close={(done) => (setSheet(null), done && (setSaid(done), load()))} />}
      {sheet === "import" && (
        <ImportPasswords
          workspace={workspace}
          signIn={p.preferences.signInForModels}
          close={(done) => {
            setSheet(null);
            if (!done) return;
            setSaid(done);
            load();
            if (!sync?.elsewhere) loadSync();
          }}
        />
      )}
    </>
  );
}

function Front({ p, logins, keys, sync, open, sheet, reload }: { p: ReturnType<typeof useBrowserPreferences>; logins: Logins; keys: Keys; sync: PasswordSyncStatus | null; open: (to: string) => void; sheet: (s: "password" | "key") => void; reload: () => void }) {
  const nav = useNav();
  const [search, setSearch] = useState("");
  const [askOff, setAskOff] = useState<"helloOff" | "keyCopyOff" | null>(null);
  const [lockError, setLockError] = useState<string | null>(null);
  const x = p.preferences!;
  const looking = !!search.trim();
  const all = logins.logins;
  const found = looking ? all.filter((l) => has(`${l.origin} ${l.username}`, search)) : [...all].sort((a, b) => (b.used ?? b.created).localeCompare(a.used ?? a.created)).slice(0, FEW);
  const foundKeys = looking ? keys.keys.filter((k) => has(k.name, search)) : keys.keys;
  const setHello = (value: boolean) => {
    setLockError(null);
    void p.save({ setting: "helloFirst", value }).then((ok) => {
      if (!ok) setLockError(value ? "Windows Hello didn’t confirm, so the passwords stay as they were." : "Windows Hello didn’t confirm, so they stay locked by it.");
      reload();
    });
  };
  // Where they stand with your other PCs, when that isn't simply "in step".
  const notice = !sync
    ? null
    : sync.tampered
      ? { label: "These aren’t syncing", detail: "Someone changed this workspace’s password keys on GitHub. See PCs & phones." }
      : sync.elsewhere
        ? { label: "These sync from this workspace’s own window", detail: "Open its window to sync them with its other PCs." }
        : !sync.joined
          ? { label: `This ${pcWord()} doesn’t have this workspace’s passwords and keys yet`, detail: `Let it in under PCs & phones. Until then, what you save here stays on this ${pcWord()}.` }
          : null;
  return (
    <>
      {all.length + keys.keys.length > 0 && <SearchField label="Search passwords and keys" value={search} onChange={setSearch} />}
      {notice && !looking && (
        <Group>
          <LinkRow label={<span className="s-wrap">{notice.label}</span>} detail={notice.detail} onClick={() => nav.go("devices")} />
        </Group>
      )}
      {(!looking || found.length > 0) && (
        <Group title="Website passwords" action={logins.available !== false && !looking ? <AddLink onClick={() => sheet("password")}>Add password</AddLink> : undefined}>
          {found.map((l) => (
            <LinkRow key={l.id} label={host(l.origin)} detail={`${l.username || "No username"}${l.quiet ? ". Chats sign in without asking" : ""}`} onClick={() => open(`password:${l.id}`)} />
          ))}
          {!looking && all.length > FEW && <LinkRow label={`See all ${all.length}`} onClick={() => open("all")} />}
          {logins.available === false ? <Row label={<span className="s-none">None saved</span>} detail={`This ${pcWord()} can’t keep passwords encrypted right now.`} /> : logins.error ? <Row label={<span className="s-none">These can’t be shown</span>} detail={logins.error} /> : !all.length && <Row label={<span className="s-none">None saved yet</span>} />}
          {!looking && (
            <Row label="Offer to save new ones" detail="When you sign in to a site in the built-in browser.">
              <Toggle label="Offer to save new ones" checked={x.savePasswords} disabled={p.saving} onChange={(value) => void p.save({ setting: "savePasswords", value })} />
            </Row>
          )}
        </Group>
      )}
      {(!looking || foundKeys.length > 0) && (
        <Group title="API keys" action={keys.available !== false && !looking ? <AddLink onClick={() => sheet("key")}>Add key</AddLink> : undefined}>
          {foundKeys.map((k) => (
            <LinkRow key={k.id} label={k.name} detail={who(k)} onClick={() => open(`key:${k.id}`)} />
          ))}
          {keys.available === false ? <Row label={<span className="s-none">None saved</span>} detail={`This ${pcWord()} can’t keep keys encrypted right now.`} /> : keys.error ? <Row label={<span className="s-none">These can’t be shown</span>} detail={keys.error} /> : !keys.keys.length && <Row label={<span className="s-none">None saved yet</span>} />}
          {!looking && (
            <Row label="Give keys to chats" detail="Only the ones you choose. Off stops them all.">
              <Toggle label="Give keys to chats" checked={x.keysToChats} disabled={p.saving} onChange={(value) => void p.save({ setting: "keysToChats", value })} />
            </Row>
          )}
        </Group>
      )}
      {looking && !found.length && !foundKeys.length && <div className="s-detail" role="status">Nothing saved matches that.</div>}
      {!looking && !isMac() && (
        <Group
          title="Windows Hello"
          note={
            lockError ? <span role="alert">{lockError}</span> : logins.lock === "os" ? (x.helloFirst ? "Windows Hello wasn’t available when these were first saved, so a program running as you could open them. Turn the first switch off and on again to lock them." : "Without it, a program running as you, like a command a model runs, could open saved passwords.") : undefined
          }
        >
          <Row label="Ask before a password is used" detail="Your PIN, fingerprint or face, each time.">
            <Toggle label="Ask before a password is used" checked={x.helloFirst} disabled={p.saving} onChange={(on) => (on ? setHello(true) : setAskOff("helloOff"))} />
          </Row>
          <Row label="Ask before a key is copied">
            <Toggle label="Ask before a key is copied" checked={x.helloToCopyKeys} disabled={p.saving} onChange={(on) => (on ? void p.save({ setting: "helloToCopyKeys", value: true }) : setAskOff("keyCopyOff"))} />
          </Row>
        </Group>
      )}
      {!looking && (
        <Group note={sync?.joined && !sync.tampered && !sync.elsewhere ? "Encrypted, and on all your PCs in this workspace." : undefined}>
          <LinkRow label="Import, export and reset" onClick={() => open("more")} />
        </Group>
      )}
      {askOff && (
        <ConfirmSheet
          c={CONFIRMS[askOff]}
          close={(off) => {
            setAskOff(null);
            if (!off) return;
            if (askOff === "helloOff") setHello(false);
            else void p.save({ setting: "helloToCopyKeys", value: false });
          }}
        />
      )}
    </>
  );
}

function All({ logins, add, open }: { logins: SavedLoginInfo[]; add?: () => void; open: (to: string) => void }) {
  const [search, setSearch] = useState("");
  const shown = logins.filter((l) => has(`${l.origin} ${l.username}`, search)).sort((a, b) => host(a.origin).localeCompare(host(b.origin)));
  return (
    <Sub title="Website passwords">
      <SearchField label="Search passwords" value={search} onChange={setSearch} />
      <Group title={search.trim() ? `${shown.length} found` : `${logins.length} saved`} action={add && <AddLink onClick={add}>Add password</AddLink>}>
        {shown.map((l) => (
          <LinkRow key={l.id} label={host(l.origin)} detail={`${l.username || "No username"}${l.quiet ? ". Chats sign in without asking" : ""}`} onClick={() => open(`password:${l.id}`)} />
        ))}
        {!shown.length && <Row label={<span className="s-none">{search.trim() ? "No saved password matches" : "None saved yet"}</span>} />}
      </Group>
    </Sub>
  );
}

type Act = (run: () => Promise<unknown>, done?: string | (() => void)) => void;
type Leave = (said: string | null, to?: string | null) => void;

function PasswordPage({ workspace, login, hello, signIn, act, leave, said }: { workspace: WorkspaceInfo; login: SavedLoginInfo; hello: boolean; signIn: boolean; act: Act; leave: Leave; said: (text: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [askQuiet, setAskQuiet] = useState(false);
  const name = host(login.origin);
  const setQuiet = (on: boolean) => act(() => api.browser.quietSignIn(workspace.id, login.id, on), on ? `Chats sign in to ${name} without asking now.` : `Chats ask again before signing in to ${name}.`);
  return (
    <Sub title={name}>
      <Group note="Models never see it. Whether Pigeon may sign in for them is set in Browser.">
        <Row label="Website">
          <span className="s-value selectable" title={login.origin}><span>{name}</span></span>
        </Row>
        <Row label="Username">
          <span className="s-value selectable" title={login.username}><span>{login.username || "None"}</span></span>
        </Row>
        <Row label="Password">
          <span className="s-value" aria-label="Hidden">••••••••••</span>
        </Row>
        <Row label="Last used">
          <span className="s-value">{login.used ? when(login.used) : "Not yet"}</span>
        </Row>
      </Group>
      {quietSite(login.origin) && (
        <Group>
          <Row label="Let chats sign in here without asking" detail={signIn ? `On this ${pcWord()} only.${hello ? " Windows Hello asks once when you turn it on, and once after Pigeon restarts." : ""}` : "Signing in for models is off, under Browser."} off={!signIn}>
            <Toggle label="Let chats sign in here without asking" checked={!!login.quiet} disabled={!signIn && !login.quiet} onChange={(on) => (on ? setAskQuiet(true) : setQuiet(false))} />
          </Row>
        </Group>
      )}
      <Group>
        <LinkRow label="Edit password" onClick={() => setEditing(true)} />
      </Group>
      <Group>
        <LinkRow danger label="Remove password" onClick={() => setRemoving(true)} />
      </Group>
      {editing && <EditPassword workspace={workspace} login={login} close={(done) => (setEditing(false), done && said(done))} />}
      {askQuiet && <ConfirmSheet c={quietSignIn(name, hello)} close={(yes) => (setAskQuiet(false), yes && setQuiet(true))} />}
      {removing && (
        <ConfirmSheet
          c={{ title: `Remove the password for ${name}?`, why: "It goes from Pigeon on all your PCs in this workspace. The website itself isn’t changed.", confirm: "Remove", keep: "Keep it", danger: true }}
          close={(yes) => {
            setRemoving(false);
            if (yes) act(() => api.browser.forgetPassword(workspace.id, login.id), () => leave(`The password for ${name} is removed.`));
          }}
        />
      )}
    </Sub>
  );
}

function AddPassword({ workspace, close }: { workspace: WorkspaceInfo; close: (said?: string) => void }) {
  const [website, setWebsite] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const { busy, error, setError, run } = useSaving();
  const save = () => website.trim() && password && run(() => api.browser.savePassword(workspace.id, { website, username, password }), () => close("Password saved."));
  return (
    <Dialog title="Add a password" busy={busy} close={() => close()} onSubmit={() => void save()} buttons={<SaveButtons busy={busy} ready={!!website.trim() && !!password} label="Save password" cancel={() => close()} />}>
      <Field label="Website" value={website} placeholder="example.com" onChange={(v) => (setWebsite(v), setError(null))} />
      <Field label="Username" value={username} onChange={setUsername} />
      <Field label="Password" secret value={password} onChange={setPassword} />
      <p className="s-detail">Encrypted at once, then sent to your other PCs. Models never see it.</p>
      {error && <p className="s-detail" role="alert">{error}</p>}
    </Dialog>
  );
}

function EditPassword({ workspace, login, close }: { workspace: WorkspaceInfo; login: SavedLoginInfo; close: (said?: string) => void }) {
  const [website, setWebsite] = useState(login.origin.replace(/^https:\/\//, ""));
  const [username, setUsername] = useState(login.username);
  const [password, setPassword] = useState("");
  const { busy, error, setError, run } = useSaving();
  const save = () => website.trim() && run(() => api.browser.savePassword(workspace.id, { id: login.id, website, username, password }), (r) => close(r.asksAgain ? "Saved. Chats ask again before signing in here." : "Saved."));
  return (
    <Dialog title="Edit password" busy={busy} close={() => close()} onSubmit={() => void save()} buttons={<SaveButtons busy={busy} ready={!!website.trim()} label="Save" cancel={() => close()} />}>
      <Field label="Website" value={website} onChange={(v) => (setWebsite(v), setError(null))} />
      <Field label="Username" value={username} onChange={setUsername} />
      <Field label="New password" secret value={password} placeholder="Leave empty to keep the one you have" onChange={setPassword} />
      <p className="s-detail">This changes what Pigeon has saved, not the password on the website.</p>
      {error && <p className="s-detail" role="alert">{error}</p>}
    </Dialog>
  );
}

function KeyPage({ workspace, k, helloCopy, act, leave }: { workspace: WorkspaceInfo; k: Key; helloCopy: boolean; act: Act; leave: Leave }) {
  const [ask, setAsk] = useState<"chats" | "remove" | null>(null);
  const remove: Confirm = { title: `Remove ${k.name}?`, why: `${k.use ? "Percy can’t call you without it. " : ""}It goes from Pigeon on all your PCs in this workspace. It still works wherever you got it.`, confirm: "Remove", keep: "Keep it", danger: true };
  return (
    <Sub title={k.name}>
      <Group note={helloCopy ? "Copying asks for your PIN, fingerprint or face first." : undefined}>
        <Row label="Key">
          <span className="s-value">{k.hint}</span>
          <Button className="btn-small" onClick={() => act(() => api.keys.copy(workspace.id, k.id), `Copied. It leaves the clipboard in a minute${isMac() ? "" : " (Windows clipboard history, if on, keeps its own copy)"}.`)}>Copy</Button>
        </Row>
        <Row label="Added">
          <span className="s-value">{when(k.created)}</span>
        </Row>
      </Group>
      <Group note={k.use ? undefined : k.reserved ? undefined : "Off: only you. Chats already open keep it until they close."}>
        {k.use ? (
          <Row label="For Percy’s calls" detail="Your calls with him run on it. Chats don’t get it, and Percy never sees it." />
        ) : (
          <Row off={k.reserved} label="Chats can use it" detail={k.reserved ? "Pigeon, Claude Code or Codex needs this name as it is, so chats can’t get it." : "Models can read a key that chats have."}>
            <Toggle
              label="Chats can use it"
              checked={k.chats}
              disabled={k.reserved && !k.chats}
              onChange={(on) => (on ? setAsk("chats") : act(() => api.keys.setChats(workspace.id, k.id, false), "Only you from now on. Models could read it while chats had it: replace it where you got it if that matters."))}
            />
          </Row>
        )}
      </Group>
      <Group>
        <LinkRow danger label="Remove key" onClick={() => setAsk("remove")} />
      </Group>
      {ask && (
        <ConfirmSheet
          c={ask === "chats" ? keyToChats(k.name) : remove}
          close={(yes) => {
            setAsk(null);
            if (!yes) return;
            if (ask === "chats") act(() => api.keys.setChats(workspace.id, k.id, true), "Chats started from now on have it.");
            else act(() => api.keys.remove(workspace.id, k.id), () => leave(`${k.name} is removed.`));
          }}
        />
      )}
    </Sub>
  );
}

const KEY_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

/** A name, the value (never shown again), and whether chats get it (off until you say). */
function AddKey({ workspace, saved, close }: { workspace: WorkspaceInfo; saved: string[]; close: (said?: string) => void }) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [chats, setChats] = useState(false);
  const { busy, error, setError, run } = useSaving();
  const trimmed = name.trim();
  const ok = KEY_NAME.test(trimmed);
  const replaces = saved.find((n) => n.toLowerCase() === trimmed.toLowerCase());
  const save = () => ok && value.trim() && run(() => api.keys.save(workspace.id, { name: trimmed, value, chats }), (k) => close(`${k.name} saved.`));
  return (
    <Dialog title="Add a key" busy={busy} close={() => close()} onSubmit={() => void save()} buttons={<SaveButtons busy={busy} ready={ok && !!value.trim()} label="Save key" cancel={() => close()} />}>
      <Field label="Name" value={name} placeholder="OPENAI_API_KEY" invalid={!!trimmed && !ok} onChange={(v) => (setName(v), setError(null))} hint={trimmed && !ok ? "Letters, digits and _ only, not starting with a digit." : replaces ? `${replaces} is saved already: this replaces it.` : undefined} />
      <Field label="Key" secret value={value} onChange={setValue} />
      <div className="s-dialog-option">
        <div className="s-text">
          <div className="s-label">Chats can use it</div>
          <div className="s-detail">Models can read a key that chats have.</div>
        </div>
        <Toggle label="Chats can use it" checked={chats} disabled={busy} onChange={setChats} />
      </div>
      <p className="s-detail">Encrypted at once, then sent to your other PCs.</p>
      {error && <p className="s-detail" role="alert">{error}</p>}
    </Dialog>
  );
}

function More({ workspace, logins, canKeys, sheet, act, setSaid, setError }: { workspace: WorkspaceInfo; logins: Logins; canKeys: boolean; sheet: (s: "import") => void; act: Act; setSaid: (t: string | null) => void; setError: (t: string | null) => void }) {
  const [ask, setAsk] = useState<"export" | "reset" | null>(null);
  const [busy, setBusy] = useState(false);
  const count = logins.logins.length;
  const env = () =>
    act(async () => {
      const r = await api.keys.importEnv(workspace.id);
      if (r) setSaid(`${plural(r.saved, "key")} from ${r.fileName}.${r.added ? ` ${r.added === 1 ? "The new one is" : `The ${r.added} new ones are`} only for you, until you choose.` : ""}`);
    });
  const out = () => {
    setBusy(true);
    setError(null);
    setSaid(null);
    void api.browser
      .exportPasswords(workspace.id)
      .then(
        (r) => r && setSaid(`${plural(r.count, "password")} exported to ${r.fileName}.${r.damaged ? ` ${r.damaged} couldn’t be opened and ${r.damaged === 1 ? "was" : "were"} left out.` : ""} Delete it once it’s imported where you need it.`),
        (e) => setError(errorText(e)),
      )
      .finally(() => setBusy(false));
  };
  return (
    <Sub title="Import, export and reset">
      <Group title="Bring them in">
        <LinkRow label="Import passwords" detail="From Chrome, Edge, Firefox, 1Password, Bitwarden or LastPass." disabled={logins.available === false} onClick={() => (setSaid(null), sheet("import"))} />
        <LinkRow label="Import a .env file" detail="Each line becomes a key. Only you, until you choose." disabled={!canKeys} onClick={env} />
      </Group>
      <Group title="Take them out">
        <Row off={!count} label="Export passwords" detail="A file another browser can import. Anyone who opens it can read them all.">
          <Button className="btn-small" disabled={busy || !count} onClick={() => setAsk("export")}>Export…</Button>
        </Row>
      </Group>
      <Group note={`Starts again with none saved in this workspace on this ${pcWord()}. A file this ${pcWord()} can’t open is kept aside, not deleted.`}>
        <LinkRow danger label="Reset saved passwords" disabled={!count && !logins.error} onClick={() => setAsk("reset")} />
      </Group>
      {ask && (
        <ConfirmSheet
          c={
            ask === "export"
              ? { title: "Export your passwords unencrypted?", why: "Anyone who opens the file can read every password. Don’t save it in a folder OneDrive or another service syncs, and delete it once it’s imported.", confirm: "Export", keep: "Cancel", danger: true }
              : { title: "Reset saved passwords?", why: `This ${pcWord()} forgets every password saved in ${workspace.name}.`, confirm: "Reset", keep: "Cancel", danger: true }
          }
          close={(yes) => {
            setAsk(null);
            if (!yes) return;
            if (ask === "export") out();
            else act(() => api.browser.resetPasswords(workspace.id), "Saved passwords are reset.");
          }}
        />
      )}
    </Sub>
  );
}

const SOURCES = [
  { value: "chrome", label: "Google Chrome", how: "In Chrome: Settings, Autofill and passwords, Google Password Manager, Settings, Export passwords. Then choose that file here." },
  { value: "edge", label: "Microsoft Edge", how: "In Edge: Settings, Passwords, the three dots, Export passwords. Then choose that file here." },
  { value: "firefox", label: "Firefox", how: "In Firefox: Passwords, the three dots, Export passwords. Then choose that file here." },
  { value: "other", label: "Another app", how: "In 1Password, Bitwarden or LastPass: export as a CSV file. Then choose that file here." },
] as const;

function ImportPasswords({ workspace, signIn, close }: { workspace: WorkspaceInfo; signIn: boolean; close: (said?: string) => void }) {
  const [source, setSource] = useState<(typeof SOURCES)[number]["value"]>("chrome");
  const [deleteFile, setDeleteFile] = useState(true);
  const [picked, setPicked] = useState<PasswordImportPreview | null>(null);
  const { busy, error, run } = useSaving();
  const cancel = () => {
    void api.browser.importCancel(workspace.id);
    close();
  };
  const fresh = picked ? picked.total - picked.already : 0;
  const go = () => {
    if (!picked) return run(() => api.browser.importPick(workspace.id), (p) => p && setPicked(p));
    if (fresh < 1) return;
    run(
      () => api.browser.importRun(workspace.id, picked.token, { signIn, deleteFile }),
      (r) =>
        close(
          `${plural(r.added, "password")} imported${r.skipped ? `, ${r.skipped} already saved` : ""}.` +
            (!deleteFile ? "" : !r.deleted ? ` ${picked.fileName} couldn’t be deleted: delete it yourself.` : isMac() ? ` ${picked.fileName} is in the Trash: empty it to be rid of it for good.` : ` ${picked.fileName} is in the Recycle Bin: empty it to be rid of it for good.`),
        ),
    );
  };
  return (
    <Dialog
      title="Import passwords"
      busy={busy}
      close={cancel}
      onSubmit={go}
      buttons={
        <>
          <Button type="button" disabled={busy} onClick={cancel}>Cancel</Button>
          <Button type="submit" kind="primary" data-first disabled={busy || (!!picked && fresh < 1)}>{!picked ? "Choose file…" : fresh < 1 ? "Nothing new to import" : `Import ${plural(fresh, "password")}`}</Button>
        </>
      }
    >
      <div className="s-card">
        {picked ? (
          <Row
            label={<span className="ellipsis">{picked.fileName}</span>}
            detail={[
              `${plural(picked.total, "password")}.`,
              picked.already ? `${picked.already} saved already, and skipped.` : "",
              picked.unreadable ? `${plural(picked.unreadable, "line")} left out: not a website sign-in.` : "",
            ].filter(Boolean).join(" ")}
          />
        ) : (
          <Row label="From">
            <Picker label="From" value={source} options={SOURCES.map(({ value, label }) => ({ value, label }))} onChange={setSource} />
          </Row>
        )}
        <Row label="Delete the file afterwards" detail="It holds every password unencrypted.">
          <Toggle label="Delete the file afterwards" checked={deleteFile} disabled={busy} onChange={setDeleteFile} />
        </Row>
      </div>
      {!picked && <p className="s-detail">{SOURCES.find((s) => s.value === source)!.how}</p>}
      {error && <p className="s-detail" role="alert">{error}</p>}
    </Dialog>
  );
}

const SaveButtons = ({ busy, ready, label, cancel }: { busy: boolean; ready: boolean; label: string; cancel: () => void }) => (
  <>
    <Button type="button" disabled={busy} onClick={cancel}>Cancel</Button>
    <Button type="submit" kind="primary" disabled={busy || !ready}>{label}</Button>
  </>
);

/** One save at a time, and what went wrong with it. */
function useSaving() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const going = useRef(false);
  const run = <T,>(work: () => Promise<T>, done: (r: T) => void) => {
    if (going.current) return;
    going.current = true;
    setBusy(true);
    setError(null);
    void work()
      .then(done, (e) => setError(errorText(e)))
      .finally(() => {
        going.current = false;
        setBusy(false);
      });
  };
  return { busy, error, setError, run };
}
