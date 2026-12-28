// Settings > Connections (Figma C1 to C10, F5): everything Pigeon is connected to, on one page.
// The AI models' accounts, your apps, GitHub, and what Percy reaches you with.

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { GuideAccount, GuideCompany } from "../../../shared/guide";
import type { SyncStatus, WorkspaceInfo } from "../../../shared/types";
import { dollars } from "../../../percy/calls";
import type { PhoneState } from "../../../percy/telegram";
import { PLAN, type Company, type PercyState, type PlanView } from "../../../percy/types";
import { ConfirmSheet, type Confirm } from "../../components/ConfirmSheet";
import { Button, Toggle } from "../../components/controls";
import { Icon } from "../../components/Icon";
import { api } from "../../lib/api";
import { plural } from "../../lib/format";
import { computerWord, pcWord } from "../../lib/platform";
import { atTime, callsUsed, usePercy } from "../Percy";
import { AccountRow, RunSetupAgain } from "../setup/Accounts";
import { COMPANY, useAccounts } from "../setup/use";
import { AppPage, AppsGroup, NeedsYou, ToolsPage, useApps } from "./Apps";
import { Dialog, errorText, Field, Group, LinkRow, Row, Sub, useNav } from "./parts";

const THEIRS: Record<GuideCompany, Company> = { chatgpt: "OpenAI", claude: "Anthropic", gemini: "Google" };
const Mark = ({ icon, className }: { icon: string; className?: string }) => (
  <span className="app-tile">
    <Icon name={icon} size={14} className={className} />
  </span>
);

export function ConnectionsSettings({ workspace }: { workspace: WorkspaceInfo }) {
  const nav = useNav();
  const accounts = useAccounts();
  const percy = usePercy();
  const apps = useApps();
  const [plans, setPlans] = useState<PlanView[]>([]);
  const mine = JSON.stringify(percy?.settings.plans);
  useEffect(() => {
    let live = true;
    const load = () => void api.percy.plans().then((x) => live && setPlans(x), () => {});
    load();
    const t = setInterval(load, 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [mine, JSON.stringify(accounts?.map((a) => a.state))]);
  const planOf = (a: GuideAccount) => plans.find((p) => p.company === THEIRS[a.id]);
  const account = nav.sub?.startsWith("ai:") ? accounts?.find((a) => a.id === nav.sub!.slice(3)) : undefined;
  if (account) return <AccountPage workspace={workspace} a={account} plan={planOf(account)} percy={percy ?? null} />;
  const app = /^(app|tools):/.test(nav.sub ?? "") ? apps?.find((a) => a.id === nav.sub!.replace(/^(app|tools):/, "")) : undefined;
  if (app) return nav.sub!.startsWith("tools:") ? <ToolsPage app={app} /> : <AppPage app={app} percy={percy ?? null} all={() => nav.open(null)} />;
  if (nav.sub === "calls" && percy) return <CallsPage s={percy} />;
  return (
    <>
      <CameOver apps={apps} />
      <NeedsYou apps={apps ?? []} />
      <Group title="AI models" note={`Any of them is enough. Each ${computerWord()} signs in for itself.`}>
        {(accounts ?? []).map((a) => {
          const name = planOf(a)?.name;
          return a.state === "in" && !a.busy && !a.error ? (
            <LinkRow key={a.id} icon={<Mark icon={COMPANY[a.id].logo} className={COMPANY[a.id].logo} />} label={COMPANY[a.id].name} detail={[a.email ?? "Signed in", name && cap(name)].filter(Boolean).join("  ·  ")} onClick={() => nav.open(`ai:${a.id}`)} />
          ) : (
            <AccountRow key={a.id} a={a} inSettings />
          );
        })}
        {!accounts && <Row label={<span className="s-none">Looking…</span>} />}
      </Group>
      <AppsGroup apps={apps} open={(id) => nav.open(`app:${id}`)} />
      <GitHub />
      {percy && percy.settings.on && (
        <Group title="Percy">
          <Calls s={percy} />
          <Telegram phone={percy.phone} />
        </Group>
      )}
      <Group>
        <RunSetupAgain />
      </Group>
    </>
  );
}

/** A new PC: there is nothing to do again (C10). */
function CameOver({ apps }: { apps: unknown }) {
  const [from, setFrom] = useState<string | null>(null);
  useEffect(() => void api.connections.came().then(setFrom, () => {}), [apps]);
  if (!from) return null;
  return (
    <Group>
      <Row icon={<Mark icon="monitor" />} label={`Your apps came over from ${from}`} detail={`Nothing to connect again. AI models sign in once on each ${pcWord()}.`}>
        <Icon name="check" size={14} className="s-check" />
      </Row>
    </Group>
  );
}

const cap = (t: string) => t.replace(/^./, (c) => c.toUpperCase());

function GitHub() {
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const [store, setStore] = useState(false);
  useEffect(() => {
    void api.sync.status().then(setSync);
    void api.setup.state().then((s) => setStore(!!s));
    return api.on("sync-status", setSync);
  }, []);
  if (!sync) return null;
  const off = sync.phase === "not-set-up";
  return (
    <Group title="Your chats, on all your devices">
      {off ? (
        <Row icon={<Mark icon="github" />} label="GitHub" detail={`Your chats are only on this ${pcWord()}.`}>
          {store && <Button className="btn-small" onClick={() => void api.setup.openSync()}>Connect</Button>}
        </Row>
      ) : sync.repoWebUrl ? (
        <LinkRow icon={<Mark icon="github" />} label="GitHub" detail="Keeps your chats in your own account." onClick={() => void api.app.openExternal(sync.repoWebUrl!)} />
      ) : (
        <Row icon={<Mark icon="github" />} label="GitHub" detail="Keeps your chats in your own account." />
      )}
    </Group>
  );
}

// ------------------------------------------------------------------ one AI account (F5)

function AccountPage({ workspace, a, plan, percy }: { workspace: WorkspaceInfo; a: GuideAccount; plan?: PlanView; percy: PercyState | null }) {
  const nav = useNav();
  const c = COMPANY[a.id];
  const [asking, setAsking] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Signed out (here, or somewhere else): there is no page for it any more.
  useEffect(() => {
    if (a.state === "out" && !busy) nav.open(null);
  }, [a.state, busy]);
  const main = workspace.id === "main";
  const ask = async () => {
    setError(null);
    let running = 0;
    if (a.id === "claude") {
      // (The first step signs nothing out: it says what would stop.)
      const r = await api.workspace.signOut(workspace.id);
      if (r.err) return setError(r.err);
      running = r.running ?? 0;
    }
    const why: Record<GuideCompany, string> = {
      chatgpt: `Chats in ${workspace.name} can’t use OpenAI’s models until you sign in again.${main ? ` This also signs out Codex’s own app and terminal on this ${pcWord()}.` : ""}`,
      claude: `Chats in ${workspace.name} can’t use Claude until you sign in again.${running ? ` ${plural(running, "chat")} running here stop now.` : ""}${main ? ` This also signs Claude Code out in the terminal on this ${pcWord()}.` : ""}`,
      gemini: `Chats can’t use Gemini until you sign in again. This also signs Antigravity out on this ${pcWord()}, in every workspace and in the terminal.`,
    };
    setAsking({ title: `Sign out of ${a.id === "gemini" ? "Google" : c.name}?`, why: why[a.id], confirm: "Sign out", keep: "Cancel", danger: true });
  };
  const out = async () => {
    setBusy(true);
    const r = await (a.id === "claude" ? api.workspace.signOut(workspace.id, true) : a.id === "chatgpt" ? api.codex.signOut() : api.agy.signOut()).catch(() => ({ ok: false, err: undefined }));
    await api.guide.accounts(true).catch(() => {});
    setBusy(false);
    if (!r.ok) setError(r.err ?? "Couldn’t sign out. Try again.");
  };
  const may = plan && percy ? plan.kind === "paid" : false;
  const setMay = (on: boolean) => {
    if (!plan || !percy) return;
    const { [plan.company]: _, ...rest } = percy.settings.plans;
    void api.percy.set({ plans: { ...rest, [plan.company]: on ? "paid" : "free" } });
  };
  // The limit that is fullest is the one that counts: when it starts again.
  const fullest = [...(plan?.meters ?? [])].sort((x, y) => y.percent - x.percent)[0];
  const at = fullest?.resetsAt ? Date.parse(fullest.resetsAt) : NaN;
  const used = plan?.left == null ? "How much is used isn’t known." : `${100 - plan.left}% used.${at > Date.now() ? ` Resets ${atTime(at)}.` : ""}`;
  return (
    <Sub title={c.name}>
      <Group>
        <Row label={a.email ?? "Signed in"} detail={`Signed in on this ${pcWord()}`} />
      </Group>
      {plan && (
        <Group title="Plan">
          <Row label={plan.name ? cap(plan.name) : PLAN[plan.company]} detail={used} />
          {percy?.settings.on && (
            <Row label="Percy may use this plan" detail={plan.kind === "unknown" ? "It doesn’t say which plan you have, so he leaves it alone until you say." : "He stays inside his daily cap."}>
              <Toggle label="Percy may use this plan" checked={may} onChange={setMay} />
            </Row>
          )}
        </Group>
      )}
      {error && <div className="s-detail" role="alert">{error}</div>}
      <Group>
        <LinkRow danger label={busy ? "Signing out…" : `Sign out of ${a.id === "gemini" ? "Google" : c.name}`} disabled={busy} onClick={() => void ask()} />
      </Group>
      {asking && <ConfirmSheet c={asking} close={(yes) => (setAsking(null), yes && void out())} />}
    </Sub>
  );
}

// ------------------------------------------------------------------ Percy: calls

function Calls({ s }: { s: PercyState }) {
  const nav = useNav();
  const [asking, setAsking] = useState(false);
  return (
    <>
      {s.calls?.key ? (
        <LinkRow icon={<Mark icon="phone" />} label="Calls" detail="Uses your OpenAI key" onClick={() => nav.open("calls")} />
      ) : (
        <Row icon={<Mark icon="phone" />} label="Calls" detail="So you and he can call each other, with Pigeon on your phone.">
          <Button className="btn-small" aria-label="Connect calls" onClick={() => setAsking(true)}>Connect</Button>
        </Row>
      )}
      {asking && <CallKey close={() => setAsking(false)} />}
    </>
  );
}

function CallKey({ close }: { close: () => void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    if (!key.trim() || busy) return;
    setBusy(true);
    setError(null);
    void api.percy
      .callKey(key.trim())
      .then((r) => (r.ok ? close() : setError(r.err ?? "It couldn’t be saved.")), () => setError("It couldn’t be checked."))
      .finally(() => setBusy(false));
  };
  return (
    <Dialog
      title="Calls with Percy"
      busy={busy}
      close={close}
      onSubmit={save}
      buttons={
        <>
          <Button type="button" disabled={busy} onClick={close}>Cancel</Button>
          <Button type="submit" kind="primary" disabled={busy || !key.trim()}>{busy ? "Checking…" : "Save"}</Button>
        </>
      }
    >
      <p className="s-detail">His voice comes from OpenAI, so what you both say on a call goes to them. It costs about 5 cents a minute, on your own key.</p>
      <Field label="Your OpenAI key" secret value={key} placeholder="sk-…" invalid={!!error} onChange={(v) => (setKey(v), setError(null))} />
      {error && <p className="s-detail" role="alert">{error}</p>}
    </Dialog>
  );
}

function CallsPage({ s }: { s: PercyState }) {
  const nav = useNav();
  const [sheet, setSheet] = useState<"replace" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const has = !!s.calls?.key;
  useEffect(() => {
    if (!has) nav.open(null);
  }, [has]);
  if (!s.calls) return null;
  return (
    <Sub title="Calls">
      <Group note="Kept encrypted. Calls use it without Windows Hello, and Percy never sees it.">
        <Row label="OpenAI key" detail="His voice comes from OpenAI.">
          <Button className="btn-small" onClick={() => setSheet("replace")}>Replace</Button>
        </Row>
        <Row label="This month" detail={callsUsed(s.calls.seconds)}>
          {s.calls.seconds > 0 && <span className="s-value">{`About ${dollars(s.calls.seconds)}`}</span>}
        </Row>
      </Group>
      <Group>
        <LinkRow label="When he may call" detail="And his voice, in his own settings." onClick={() => nav.go("percy", "messages")} />
      </Group>
      {error && <div className="s-detail" role="alert">{error}</div>}
      <Group>
        <LinkRow danger label="Remove calls" onClick={() => setSheet("remove")} />
      </Group>
      {sheet === "replace" && <CallKey close={() => setSheet(null)} />}
      {sheet === "remove" && (
        <ConfirmSheet
          c={{ title: "Remove calls?", why: "You and Percy can’t call each other any more. Pigeon forgets the key; it still works at OpenAI.", confirm: "Remove", keep: "Keep it", danger: true }}
          close={(yes) => {
            setSheet(null);
            if (yes) void api.percy.callKey(null).then((r) => !r.ok && setError(r.err ?? "It couldn’t be removed."), (e) => setError(errorText(e)));
          }}
        />
      )}
    </Sub>
  );
}

// ------------------------------------------------------------------ Percy: Telegram

/** The way to your phone without the app: the token, your Start in Telegram, whether it was you, and done. */
function Telegram({ phone }: { phone: PhoneState }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  /** It ended because you said so, not because nobody pressed Start in time. */
  const mine = useRef(false);
  const before = useRef(phone.step);
  useEffect(() => {
    if (before.current === "waiting" && phone.step === "none" && !mine.current) setSaid("Nobody pressed Start in time, so the token wasn’t kept.");
    if (before.current !== "on" && phone.step === "on") setOpen(false);
    before.current = phone.step;
    mine.current = false;
  }, [phone.step]);
  const stop = () => ((mine.current = true), void api.percy.phoneRemove());
  const mark = <Mark icon="send" />;
  let row: ReactNode;
  if (phone.step === "on")
    row = (
      <Row icon={mark} label="Telegram" detail={said ?? `Reaches ${phone.to.name} through @${phone.to.bot}.`}>
        <Button
          className="btn-small"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void api.percy
              .phoneTest()
              .then((r) => setSaid(r.ok ? "Sent. Look at your phone." : (r.err ?? "It didn’t get there.")), () => setSaid("It didn’t get there."))
              .finally(() => setBusy(false));
          }}
        >
          Send a test
        </Button>
        <Button className="btn-small" kind="plain" aria-label="Remove Telegram" onClick={() => setRemoving(true)}>Remove</Button>
      </Row>
    );
  else
    row = (
      <Row icon={mark} label="Telegram" detail={said ?? (phone.step === "found" ? `${phone.name} pressed Start.` : phone.step === "waiting" ? "Waiting for you to press Start." : "Not connected")}>
        <Button className="btn-small" aria-label="Connect Telegram" onClick={() => (setSaid(null), setOpen(true))}>{phone.step === "none" ? "Connect" : "Continue"}</Button>
      </Row>
    );
  return (
    <>
      {row}
      {open && phone.step !== "on" && <TelegramSheet phone={phone} close={() => setOpen(false)} stop={stop} />}
      {removing && <ConfirmSheet c={{ title: "Remove Telegram?", why: "Percy stops writing to you there. The bot stays in Telegram until you delete it with @BotFather.", confirm: "Remove", keep: "Keep it", danger: true }} close={(yes) => (setRemoving(false), yes && stop())} />}
    </>
  );
}

function TelegramSheet({ phone, close, stop }: { phone: PhoneState; close: () => void; stop: () => void }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = () => {
    if (phone.step !== "none" || !token.trim() || busy) return;
    setBusy(true);
    setError(null);
    void api.percy
      .phoneStart(token)
      .then((r) => !r.ok && setError(r.err), () => setError("It couldn’t be checked."))
      .finally(() => setBusy(false));
  };
  if (phone.step === "found")
    return (
      <Dialog title={`Is ${phone.name} you?`} close={close} buttons={<><Button type="button" onClick={() => void api.percy.phoneNo()}>Not me</Button><Button type="button" kind="primary" data-first onClick={() => void api.percy.phoneYes()}>That’s me</Button></>}>
        <p className="s-detail">They pressed Start in Telegram. Percy’s messages would go there.</p>
      </Dialog>
    );
  if (phone.step === "waiting")
    return (
      <Dialog title="Press Start in Telegram" close={close} buttons={<><Button type="button" onClick={() => (stop(), close())}>Cancel</Button><Button type="button" kind="primary" data-first onClick={() => void api.app.openExternal(`https://t.me/${phone.bot}`)}>Open Telegram</Button></>}>
        <p className="s-detail">{`Open @${phone.bot} in Telegram and press Start.`}</p>
        <p className="s-detail" role="status">Waiting for you…</p>
      </Dialog>
    );
  return (
    <Dialog title="Connect Telegram" busy={busy} close={close} onSubmit={next} buttons={<><Button type="button" disabled={busy} onClick={close}>Cancel</Button><Button type="submit" kind="primary" disabled={busy || !token.trim()}>Continue</Button></>}>
      <p className="s-detail">Percy writes to you from a bot of your own, so nobody else is in between. In Telegram, open @BotFather and send /newbot. It gives you a token: paste it here.</p>
      <Field label="The token from BotFather" secret value={token} invalid={!!error} onChange={(v) => (setToken(v), setError(null))} />
      {error && <p className="s-detail" role="alert">{error}</p>}
    </Dialog>
  );
}
