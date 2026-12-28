// People in a team's workspace (Figma "Team workspaces", T1 to T12): who is who in the sidebar,
// the list and the chat; keeping a chat private; and Settings > People with Share this workspace.
// With one person here, none of it shows (the main process sends no people then).

import { useEffect, useId, useRef, useState } from "react";
import type { ConversationDetail, PersonRef, PersonSummary, TeamInfo } from "../../shared/types";
import { companyOfId } from "../../shared/models";
import { AppMark } from "../components/AppMark";
import { ConfirmSheet } from "../components/ConfirmSheet";
import { Icon } from "../components/Icon";
import { OverAll } from "../components/OverAll";
import { Button, GlassCircle, IconButton, Spinner, Toggle, ToolbarButton } from "../components/controls";
import { api } from "../lib/api";
import { SEP, plural, time24 } from "../lib/format";
import { pcWord } from "../lib/platform";
import { useStore } from "../lib/store";

type Team = TeamInfo & { fresh: boolean };

/** "Maya", "Maya and Leo", "Maya, Leo and Ana". */
export const nameList = (names: string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
export const nameOf = (p: PersonRef) => (p.me ? "You" : p.name);

/** A person's coloured circle with their initial. */
export function Avatar({ person }: { person: PersonRef }) {
  return (
    <span className={`avatar c-${person.color}`} aria-hidden="true">
      {[...person.name.trim()][0]?.toUpperCase() ?? "?"}
    </span>
  );
}

/** Over a message: who sent it, and when. */
export function SentBy({ person, ts }: { person: PersonRef | undefined; ts?: string | null }) {
  if (!person) return null;
  return (
    <div className="sent-by">
      <Avatar person={person} />
      <span className="name">{nameOf(person)}</span>
      {ts && <span title={new Date(ts).toLocaleString()}>{time24(ts)}</span>}
    </div>
  );
}

// ------------------------------------------------------------------ in a chat

export async function setFollow(id: string, on: boolean) {
  const r = await api.edit.apply(id, "follow", on);
  if (!r.ok) useStore.getState().toast({ text: r.err ?? "That couldn't be changed", icon: "alert" });
}

/** Someone else's chat: hear of its news, or not. (Your own you always do.) */
export function FollowButton({ detail, narrow }: { detail: ConversationDetail; narrow: boolean }) {
  const { row } = detail;
  if (row.starter === undefined || row.starter?.me || row.private) return null;
  const on = !!row.followed;
  const label = on ? "Following" : "Follow";
  const title = on ? "You're told when this chat changes. Click to stop." : "Be told when this chat changes";
  const press = () => void setFollow(row.id, !on);
  return narrow ? (
    <GlassCircle icon="bell" label={`${label}: ${title}`} aria-pressed={on} onClick={press} />
  ) : (
    <ToolbarButton icon="bell" title={title} aria-pressed={on} onClick={press}>
      {label}
    </ToolbarButton>
  );
}

/** Marks a chat private; when others may have it already, says so first (T7). */
export async function makePrivate(id: string, evenIfUploaded = false) {
  const r = await api.chat.setPrivate(id, true, evenIfUploaded);
  const s = useStore.getState();
  if (r.ok) s.toast({ text: `Private. It stays on this ${pcWord()}.`, icon: "check" });
  else if (r.code === "uploaded" && !evenIfUploaded) useStore.setState({ privacy: { id, ask: "hide", others: r.others ?? [] } });
  else s.toast({ text: r.err ?? "This chat couldn't be made private", icon: "alert", durationMs: 8000 });
}
export const askShare = (id: string) => useStore.setState({ privacy: { id, ask: "share", others: (useStore.getState().sidebar?.people ?? []).filter((p) => !p.me).map((p) => p.name) } });

export function PrivacySheet() {
  const p = useStore((s) => s.privacy);
  const toast = useStore((s) => s.toast);
  if (!p) return null;
  const close = () => useStore.setState({ privacy: null });
  const share = async () => {
    const r = await api.chat.setPrivate(p.id, false);
    toast(r.ok ? { text: "Shared. It uploads now.", icon: "check" } : { text: r.err ?? "This chat couldn't be shared", icon: "alert" });
  };
  if (p.ask === "share")
    return (
      <PlainSheet
        title="Share this chat?"
        lines={[p.others.length ? `Everything in it uploads to the workspace, so ${nameList(p.others)} can read it.` : "Everything in it uploads to the workspace, for all its PCs."]}
        action="Share it"
        onAction={() => void share()}
        close={close}
      />
    );
  return (
    <PlainSheet
      title={p.others.length ? "Others may already have this chat" : "This chat is already uploaded"}
      lines={[
        `It’s been uploaded, so ${p.others.length ? nameList(p.others) : "other PCs"} may have a copy. Making it private can’t take that back.`,
        `From now on, new messages stay on this ${pcWord()}.`,
        "It leaves everyone else’s list, but a copy stays in the workspace’s history on GitHub.",
      ]}
      action="Make private"
      onAction={() => void makePrivate(p.id, true)}
      close={close}
    />
  );
}

/** A small question with Cancel and one action (T7). */
function PlainSheet({ title, lines, action, onAction, close }: { title: string; lines: string[]; action: string; onAction: () => void; close: () => void }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    return () => void requestAnimationFrame(() => before?.isConnected && before.focus());
  }, []);
  return (
    <OverAll>
      <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
        <div
          className="s-dialog plain-sheet"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby={`${id}-t`}
          aria-describedby={`${id}-d`}
          ref={box}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") close();
            if (e.key !== "Tab") return;
            const items = [...(box.current?.querySelectorAll<HTMLElement>("button") ?? [])];
            e.preventDefault();
            items[(items.indexOf(document.activeElement as HTMLElement) + (e.shiftKey ? items.length - 1 : 1)) % items.length]?.focus();
          }}
        >
          <h2 id={`${id}-t`}>{title}</h2>
          <div id={`${id}-d`} className="plain-lines">
            {lines.map((l) => (
              <p key={l} className="s-detail">
                {l}
              </p>
            ))}
          </div>
          <div className="s-actions-row">
            <Button kind="plain" autoFocus onClick={close}>
              Cancel
            </Button>
            <Button
              kind="primary"
              onClick={() => {
                close();
                onAction();
              }}
            >
              {action}
            </Button>
          </div>
        </div>
      </div>
    </OverAll>
  );
}

/** "Work on a copy": a chat of your own with everything so far; what you were typing goes with it. */
async function workOnCopy(id: string) {
  const s = useStore.getState();
  const r = await api.chat.copy(id);
  if (!r.ok || !r.conversationId) return void s.toast({ text: r.err ?? "It couldn't be copied", icon: "alert" });
  const draft = useStore.getState().composer.drafts[id] ?? "";
  if (draft) s.setDraft(r.conversationId, draft);
  await useStore.getState().refresh();
  // (Somewhere else by now: the copy waits in the list.)
  if (useStore.getState().selectedId === id) await s.select(r.conversationId);
  if (draft) s.setDraft(id, "");
  s.toast({ text: "This is your own copy. The original carries on without you.", icon: "check" });
}

/** Over the message box: someone is replying (T9), nobody can tell (T10), it's private (T6), or it's someone else's (T8). */
export function ChatNotice({ detail }: { detail: ConversationDetail }) {
  const [copying, setCopying] = useState(false);
  const { row, turn } = detail;
  const atPc = document.body.dataset.platform !== "android";
  const line = (icon: string, title: string, sub: string, action?: React.ReactNode) => (
    <div className="banner accent people-notice" role="status">
      <Icon name={icon} />
      <div className="text">
        <span className="title">{title}</span>
        <span className="sub">{sub}</span>
      </div>
      {action}
    </div>
  );
  if (turn?.state === "theirs")
    return line(
      "git-fork",
      turn.saving ? `${turn.mine ? "Your" : `${turn.name}’s`} reply on ${turn.pc} is uploading` : `${turn.mine ? "You’re" : `${turn.name} is`} replying on ${turn.pc}`,
      turn.saving ? "You can send in a moment. What you type here is kept." : "You can send when the reply is finished. What you type here is kept.",
      atPc && !row.server ? (
        <Button
          kind="plain"
          disabled={copying}
          onClick={() => {
            setCopying(true);
            void workOnCopy(row.id).finally(() => setCopying(false));
          }}
        >
          {copying ? "Copying…" : "Work on a copy"}
        </Button>
      ) : undefined,
    );
  if (turn?.state === "unknown") return line("git-fork", "Can’t check if anyone else is replying", "Pigeon can’t reach the other PCs. If two people reply, the chat splits in two and both parts are kept.");
  if (row.private)
    return line(
      "info",
      `Private: only on this ${pcWord()}`,
      "It isn’t uploaded, so it’s not backed up and won’t be on your phone or other PCs.",
      <Button kind="plain" onClick={() => askShare(row.id)}>
        Share it
      </Button>,
    );
  if (detail.theirs && row.starter)
    return line("info", `You’re in ${row.starter.name}’s chat`, `Your reply uses your own ${{ Anthropic: "Claude", OpenAI: "ChatGPT", Google: "Google" }[companyOfId(row.model ?? "claude")]} account and the ${row.projectLabel} folder on this ${pcWord()}. ${row.starter.name} will see it.`);
  return null;
}

// ------------------------------------------------------------------ who is it for, who are you (T1, T2)

function Radios<T extends string>({ label, value, onChange, options, disabled }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; title: string; sub: string }[]; disabled?: boolean }) {
  const name = useId();
  return (
    <div className="checklist radio-list" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.value} className="check-row">
          <input type="radio" name={name} checked={value === o.value} disabled={disabled} onChange={() => onChange(o.value)} />
          <span>
            <span className="t1">{o.title}</span>
            <span className="t2">{o.sub}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

/** T1: just you, or a team. */
export function ForWhom({ workspace, onDone }: { workspace: string; onDone: (team: boolean) => void }) {
  const [v, setV] = useState<"me" | "team">("me");
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <>
      <h1 id="ws-title" ref={title} tabIndex={-1}>{`Who is ${workspace} for?`}</h1>
      <p className="lede">You can change this later in Settings.</p>
      <Radios
        label={`Who is ${workspace} for?`}
        value={v}
        onChange={setV}
        options={[
          { value: "me", title: "Just me", sub: "Your chats on all your PCs. No names or people shown." },
          { value: "team", title: "A team", sub: "Shows who started each chat and who sent each message." },
        ]}
      />
      <div className="row-actions">
        <Button kind="primary" onClick={() => onDone(v === "team")}>
          Continue
        </Button>
      </div>
      <p className="foot">Either way, chats sync through one private GitHub repository.</p>
    </>
  );
}

/** T2: whose PC this is. (`id` null: the workspace this window is in.) */
export function WhoAreYou({ id, workspace, people, onDone, onBack }: { id: string | null; workspace: string; people: PersonSummary[]; onDone: () => void; onBack?: () => void }) {
  const [pick, setPick] = useState("new");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  const ready = pick !== "new" || !!name.trim();
  const save = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const r = await api.workspace.setTeam(id, { team: true, ...(pick === "new" ? { name: name.trim() } : { me: pick }) }).catch((e: Error) => ({ ok: false, err: e.message }));
    setBusy(false);
    if (r.ok) onDone();
    else setError(r.err ?? "Your name couldn't be saved");
  };
  return (
    <>
      <h1 id="ws-title" ref={title} tabIndex={-1}>{`Who are you in ${workspace}?`}</h1>
      <p className="lede">Your name shows on chats you start and messages you send, from all your PCs.</p>
      {people.length > 0 && (
        <Radios
          label="Who are you?"
          value={pick}
          disabled={busy}
          onChange={setPick}
          options={[...people.map((p) => ({ value: p.id, title: p.name, sub: p.pcs.join(", ") || "No PC yet" })), { value: "new", title: "I’m new here", sub: "Add your name below" }]}
        />
      )}
      {pick === "new" && (
        <div className="ws-form">
          <label>
            <span>Your name</span>
            <input type="text" value={name} maxLength={40} disabled={busy} onChange={(e) => (setName(e.target.value), setError(null))} onKeyDown={(e) => e.key === "Enter" && void save()} />
          </label>
        </div>
      )}
      {error && <p className="ws-error" role="alert">{error}</p>}
      <div className="row-actions">
        <Button kind="primary" disabled={!ready || busy} onClick={() => void save()}>
          {busy ? (
            <>
              <Spinner size={14} /> Saving…
            </>
          ) : (
            "Continue"
          )}
        </Button>
        {onBack && (
          <Button kind="plain" disabled={busy} onClick={onBack}>
            Back
          </Button>
        )}
      </div>
      {people.length > 0 && <p className="foot">{`Used ${workspace} on another PC? Pick your name instead of adding it again.`}</p>}
    </>
  );
}

function WhoSheet({ id, workspace, people, close }: { id: string | null; workspace: string; people: PersonSummary[]; close: () => void }) {
  return (
    <div className="scrim" onKeyDown={(e) => e.key === "Escape" && close()}>
      <div className="sheet ws-sheet" role="dialog" aria-modal="true" aria-labelledby="ws-title">
        <IconButton icon="x" label="Close" className="close" onClick={close} />
        <div className="welcome-icon" aria-hidden>
          <AppMark size={72} />
        </div>
        <WhoAreYou id={id} workspace={workspace} people={people} onDone={close} />
      </div>
    </div>
  );
}

/** A team's workspace where this PC hasn't said whose it is (someone turned Team on): asked once, closable. */
export function WhoPrompt() {
  const [team, setTeam] = useState<Team | null>(null);
  const [closed, setClosed] = useState(false);
  const busy = useStore((s) => !!s.addWorkspace || s.welcome || !!s.switchingTo);
  const name = useStore((s) => s.workspaces?.workspaces.find((w) => w.id === s.workspaces?.current)?.name);
  useEffect(() => {
    const load = () => void api.workspace.team().then(setTeam, () => {});
    load();
    return api.on("team-changed", load);
  }, []);
  if (closed || busy || !team?.on || team.me || !team.supported) return null;
  return <WhoSheet id={null} workspace={name ?? "this workspace"} people={team.people} close={() => setClosed(true)} />;
}

// ------------------------------------------------------------------ Settings > People (T11, T12)

const Chevron = () => (
  <span className="s-value">
    <Icon name="chevron-right" size={12} />
  </span>
);

export function PeoplePage({ workspace, here, onShare }: { workspace: { id: string; name: string }; here: boolean; onShare: () => void }) {
  const [team, setTeam] = useState<Team | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<"who" | "off" | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const load = () => api.workspace.team(workspace.id).then((t) => (setTeam(t), setFailed(!t)), () => setFailed(true));
  useEffect(() => {
    void load();
    const a = api.on("team-changed", () => void load());
    // (Counts follow the chats.)
    const b = here ? api.on("index-changed", (ids) => ids === null && void load()) : () => {};
    return () => {
      a();
      b();
    };
  }, [workspace.id, here]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!team) return <div className="s-detail" role={failed ? "alert" : "status"}>{failed ? "People couldn't be loaded." : "Loading"}</div>;
  const change = async (c: { team?: boolean; name?: string; rename?: boolean }) => {
    setBusy(true);
    setError(null);
    const r = await api.workspace.setTeam(workspace.id, c).catch((e: Error) => ({ ok: false, err: e.message }));
    setBusy(false);
    if (!r.ok) setError(r.err ?? "That couldn't be saved");
    await load();
    return r.ok;
  };
  const others = team.people.filter((p) => !p.me);
  const mine = team.people.find((p) => p.me);
  const toggle = (on: boolean) => {
    if (on) return team.me ? void change({ team: true }) : setAsking("who");
    // Everyone's names go, not only yours.
    if (others.length) setAsking("off");
    else void change({ team: false });
  };
  const saveName = async () => {
    const name = naming?.trim();
    if (!name || busy) return;
    if (name === team.me?.name || (await change({ name, rename: true }))) setNaming(null);
  };
  return (
    <>
      <section className="s-group">
        <div className="s-card">
          <div className="s-row">
            <div className="s-text">
              <div className="s-label">Team workspace</div>
              <div className="s-detail">{team.supported ? "Shows who started each chat and who sent each message." : `This needs the sync engine's update on this ${pcWord()}. It updates by itself within ten minutes.`}</div>
            </div>
            <Toggle label="Team workspace" checked={team.on} disabled={busy || !team.supported} onChange={toggle} />
          </div>
          {team.on &&
            (naming !== null ? (
              <form
                className="s-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveName();
                }}
                onKeyDown={(e) => e.key === "Escape" && setNaming(null)}
              >
                <div className="s-text ws-form people-name">
                  <input type="text" aria-label="Your name" value={naming} maxLength={40} autoFocus disabled={busy} onChange={(e) => setNaming(e.target.value)} />
                </div>
                <Button kind="plain" disabled={busy} onClick={() => setNaming(null)}>
                  Cancel
                </Button>
                <Button kind="primary" type="submit" disabled={busy || !naming.trim()}>
                  Save
                </Button>
              </form>
            ) : (
              <button type="button" className="s-row s-link" onClick={() => (team.me ? setNaming(team.me.name) : setAsking("who"))}>
                <div className="s-text">
                  <div className="s-label">Your name</div>
                  <div className="s-detail">{!team.me ? `Say who uses this ${pcWord()}, and names show.` : (mine?.pcs.length ?? 0) > 1 ? `The same on ${nameList(mine!.pcs)}.` : "The same on all your PCs."}</div>
                </div>
                <span className="s-value">
                  <span>{team.me?.name ?? "Add it…"}</span>
                </span>
              </button>
            ))}
        </div>
        {error && <p className="s-detail s-warn people-note" role="alert">{error}</p>}
        {team.on && <p className="s-detail people-note">With only one person here, names, people and following stay hidden.</p>}
      </section>
      {team.on && team.people.length > 0 && (
        <section className="s-group">
          <div className="s-group-title">{`People · ${team.people.length}`}</div>
          <div className="s-card">
            {team.people.map((p) => (
              <div className="s-row" key={p.id}>
                <div className="s-text">
                  <div className="s-label">{p.me ? `${p.name} (you)` : p.name}</div>
                  <div className="s-detail">{[p.pcs.join(", ") || "No PC yet", here && team.active ? plural(p.count, "chat") : null].filter(Boolean).join(SEP)}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      <section className="s-group">
        <div className="s-group-title">Add someone</div>
        <div className="s-card">
          <button type="button" className="s-row s-link" onClick={onShare}>
            <div className="s-text">
              <div className="s-label">Share this workspace…</div>
              <div className="s-detail">See what they’ll get, then add them on GitHub.</div>
            </div>
            <Chevron />
          </button>
        </div>
      </section>
      {asking === "who" && <WhoSheet id={workspace.id} workspace={workspace.name} people={team.people} close={() => (setAsking(null), void load())} />}
      {asking === "off" && (
        <ConfirmSheet
          c={{ title: "Turn this off for everyone?", why: `Names, people and following stop showing for ${nameList(others.map((p) => p.name))} too, and dots show for every chat again. No chat is deleted, and private chats stay private.`, confirm: "Turn off", keep: "Keep it on" }}
          close={(yes) => {
            setAsking(null);
            if (yes) void change({ team: false });
          }}
        />
      )}
    </>
  );
}

export function SharePage({ workspace }: { workspace: { id: string; name: string } }) {
  const [team, setTeam] = useState<Team | null>(null);
  useEffect(() => void api.workspace.team(workspace.id).then(setTeam, () => {}), [workspace.id]);
  const url = team?.repoUrl ?? null;
  const repo = url?.replace(/^https:\/\/github\.com\//, "");
  const row = (label: string, detail: string, value?: string) => (
    <div className="s-row">
      <div className="s-text">
        <div className="s-label">{label}</div>
        <div className="s-detail">{detail}</div>
      </div>
      {value && <span className="s-value keep">{value}</span>}
    </div>
  );
  const link = (label: string, detail: string) =>
    url ? (
      <button type="button" className="s-row s-link" title={url} onClick={() => void api.app.openExternal(url)}>
        <div className="s-text">
          <div className="s-label">{label}</div>
          <div className="s-detail">{detail}</div>
        </div>
        <Chevron />
      </button>
    ) : (
      row(label, detail)
    );
  return (
    <div className="share-page">
      <div className="banner">
        <Icon name="triangle-alert" className="warn" />
        <div className="text">
          <span className="title">Only share this with people you trust with everything in it</span>
          <span className="sub">You can’t take back what they’ve already downloaded.</span>
        </div>
      </div>
      <section className="s-group">
        <div className="s-group-title">What they get</div>
        <div className="s-card">
          {row("Every chat, old and new", "Except the ones kept private. The names of your projects can be read too.", "Straight away")}
          {row("Saved logins and API keys", `The website passwords and keys saved in ${workspace.name}.`, "Once you approve their PC")}
          {row("Your Claude, ChatGPT and Google accounts", "Everyone signs in with their own.", "Never")}
        </div>
      </section>
      <section className="s-group">
        <div className="s-group-title">How to add someone</div>
        <div className="s-card">
          {link("1. Open the repository on GitHub", `${repo ?? "This workspace’s repository"}, then Settings > Collaborators.`)}
          {row("2. Add them by their GitHub name", "GitHub emails them an invite to accept.")}
          {row("3. They add the workspace in Pigeon", "Add workspace, choose this repository, then sign in with their own accounts.")}
        </div>
      </section>
      <section className="s-group">
        <div className="s-group-title">If someone leaves</div>
        <div className="s-card">{link("Remove them on GitHub", "They keep what they already have, so change the logins and keys they had.")}</div>
      </section>
      {team && !team.on && <p className="s-detail people-note">Turn on Team workspace under People first, so everyone’s names show.</p>}
    </div>
  );
}
