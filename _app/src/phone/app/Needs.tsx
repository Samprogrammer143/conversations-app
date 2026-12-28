// "Needs you": what waits for an answer, wherever it runs, then what finished since you looked.
import { useMemo, useState } from "react";
import type { PhoneNews } from "../../shared/phone-news";
import type { PermissionRequest } from "../../shared/types";
import { named } from "../../percy/messages";
import type { Action, PercyState } from "../../percy/types";
import { asking } from "../../renderer/features/setup/PairingCard";
import { Icon } from "../../renderer/components/Icon";
import { api } from "../../renderer/lib/api";
import { rowTime, time24 } from "../../renderer/lib/format";
import { useStore, visibleRows } from "../../renderer/lib/store";
import { Big, cls, Group, Header, MenuButton } from "./kit";
import { finished, isBusy, percyAsks, seen, useLive } from "./live";
import { useNav } from "./nav";
import { openChat } from "./open";
import { PercyPixels } from "./Percy";

/** How much waits (the dot on the tray), and all of it. */
export function useNeeds() {
  const pending = useLive((s) => s.pending);
  const percy = useLive((s) => s.percy);
  const news = useLive((s) => s.news);
  const status = useLive((s) => s.status);
  const pairing = useLive((s) => s.pairing);
  const list = useStore((s) => s.list);
  const hidden = useStore((s) => s.hidden);
  return useMemo(() => {
    const rows = visibleRows({ list, hidden });
    const asks = percyAsks(percy);
    const all = finished(news, rows, status);
    const limits = all.filter((n) => n.kind === "limit");
    const done = all.filter((n) => n.kind !== "limit");
    const joining = asking(pairing);
    return { pending, asks, limits, done, joining, rows, percy, urgent: pending.length + asks.length + limits.length + (joining ? 1 : 0), any: pending.length + asks.length + all.length + (joining ? 1 : 0) > 0 };
  }, [pending, percy, news, status, pairing, list, hidden]);
}

const at = (iso: string | number) => rowTime(typeof iso === "number" ? new Date(iso).toISOString() : iso);
const gone = () => useStore.getState().toast({ text: "It stopped waiting for that answer", icon: "alert" });

function Card({ title, time, icon, onOpen, children, foot }: { title: string; time: string; icon?: React.ReactNode; onOpen?: () => void; children: React.ReactNode; foot?: React.ReactNode }) {
  return (
    <article className="ph-need" aria-label={title}>
      <button type="button" className="top" onClick={onOpen} disabled={!onOpen}>
        {icon}
        <span className="t ellipsis">{title}</span>
        <span className="when">{time}</span>
      </button>
      {children}
      {foot && <div className="do">{foot}</div>}
    </article>
  );
}

function Permission({ p, title }: { p: PermissionRequest; title: string }) {
  const [sent, setSent] = useState(false);
  const say = (d: "allow" | "deny") => {
    setSent(true);
    void api.chat.respond(p.requestId, d).catch(() => (setSent(false), useStore.getState().toast({ text: "That didn’t reach your PC. Try again.", icon: "alert" })));
  };
  return (
    <Card
      title={title}
      time={at(p.createdAt)}
      onOpen={() => openChat(p.conversationId)}
      foot={
        <>
          <Big disabled={sent} onClick={() => say("deny")}>
            Deny
          </Big>
          <Big kind={p.destructive ? "danger" : "accent"} disabled={sent} onClick={() => say("allow")}>
            Allow
          </Big>
        </>
      }
    >
      <p>{p.title}</p>
      {p.body && <pre>{p.body}</pre>}
      {p.consequence && <p className="warn">{p.consequence}</p>}
    </Card>
  );
}

/** One question with a few answers is answered here; anything longer in its chat. */
function Question({ p, title }: { p: PermissionRequest; title: string }) {
  const [sent, setSent] = useState(false);
  const [q] = p.questions!;
  const short = p.questions!.length === 1 && !q.multiSelect && q.options.length > 0 && q.options.length <= 4 && !q.options.some((o) => o.preview);
  return (
    <Card title={title} time={at(p.createdAt)} onOpen={() => openChat(p.conversationId)}>
      <p>{q.question.trim()}</p>
      <div className="answers">
        {short &&
          q.options.map((o) => (
            <button
              key={o.label}
              type="button"
              disabled={sent}
              onClick={() => {
                setSent(true);
                void api.chat.answer(p.requestId, { [q.question]: o.label }).then((ok) => !ok && gone(), () => setSent(false));
              }}
            >
              <span className="t">{o.label}</span>
              {o.description && <span className="s">{o.description}</span>}
            </button>
          ))}
        <button type="button" className="else" onClick={() => openChat(p.conversationId)}>
          {short ? "Something else" : p.questions!.length > 1 ? `Answer ${p.questions!.length} questions` : "Answer"}
        </button>
      </div>
    </Card>
  );
}

function PercyAsk({ a, s }: { a: Action; s: PercyState }) {
  const [sent, setSent] = useState(false);
  const told = a.kind === "told" || a.kind === "away";
  const say = (yes: boolean) => {
    setSent(true);
    void api.percy.decide(a.id, yes).catch(() => setSent(false));
  };
  const open = () => {
    const m = s.messages.findLast((x) => x.action === a.id);
    useNav.setState((n) => ({ tab: "percy", pages: { ...n.pages, percy: [] } }));
    if (m) useStore.setState({ percyAt: { id: m.id, n: Date.now() } });
  };
  return (
    <Card
      title="Percy"
      icon={<PercyPixels size={1.25} />}
      time={at(a.at)}
      onOpen={open}
      foot={
        <>
          <Big disabled={sent} onClick={() => say(false)}>
            No
          </Big>
          <Big kind="accent" disabled={sent} onClick={() => say(true)}>
            {told ? "That’s right" : "Yes"}
          </Big>
        </>
      }
    >
      <p>{a.what ? named(a.what, s.chats) : a.title}</p>
      {/* (His words above; what would really be done, whole, here.) */}
      {a.details && <pre className="plain">{a.what ? `${a.title}\n${a.details}` : a.details}</pre>}
    </Card>
  );
}

export function Needs() {
  const n = useNeeds();
  const name = (id: string, or?: string) => n.rows.find((r) => r.id === id)?.title ?? or ?? "A chat";
  const status = useLive((s) => s.status);
  const chats = n.done.map((d) => d.chat);
  const row = (d: PhoneNews) => (
    <div key={d.chat} className="ph-done">
      <button type="button" className="text" onClick={() => openChat(d.chat)}>
        <span className="t ellipsis">{name(d.chat, d.title)}</span>
        <span className={cls("s ellipsis", d.kind === "stopped" && "bad")}>{d.kind === "stopped" ? `Stopped. ${d.line}` : d.line}</span>
      </button>
      <span className="when">{at(d.at)}</span>
      <button type="button" className="tick" aria-label={`Done with ${name(d.chat, d.title)}`} onClick={() => seen([d.chat])}>
        <Icon name="check" size={14} />
      </button>
    </div>
  );
  return (
    <section className="ph-page root" aria-label="Needs you">
      <Header left={<MenuButton />} title="Needs you" />
      {n.any ? (
        <div className="ph-scroll needs">
          {n.joining && (
            <Card title={n.joining.name} icon={<Icon name="lock" size={18} />} time="Now" foot={<Big kind="accent" onClick={() => useNav.setState({ joinHidden: null })}>Look</Big>}>
              <p>It wants to join this workspace. Is that you?</p>
            </Card>
          )}
          {n.pending.map((p) => (p.questions?.length ? <Question key={p.requestId} p={p} title={name(p.conversationId)} /> : <Permission key={p.requestId} p={p} title={name(p.conversationId)} />))}
          {n.percy && n.asks.map((a) => <PercyAsk key={a.id} a={a} s={n.percy!} />)}
          {n.limits.map((l) => (
            <Card key={l.chat} title={name(l.chat, l.title)} time={at(l.at)} onOpen={() => openChat(l.chat)} foot={<><Big onClick={() => seen([l.chat])}>Leave it</Big><Big kind="accent" onClick={() => switchModel(l.chat)}>Switch model</Big></>}>
              <p>{l.until ? `It hit its limit until ${time24(new Date(l.until).toISOString())}` : l.line}</p>
            </Card>
          ))}
          {n.done.length > 0 && (
            <Group label="Finished">
              {n.done.map(row)}
              {n.done.length > 2 && (
                <button type="button" className="ph-cell quiet" onClick={() => seen(chats.filter((c) => !isBusy(status[c])))}>
                  <span className="text">
                    <span className="t">Clear all</span>
                  </span>
                </button>
              )}
            </Group>
          )}
        </div>
      ) : (
        <div className="ph-empty">
          <Icon name="tray" size={40} />
          <h2>Nothing needs you</h2>
          <p>Approvals, questions and finished chats land here.</p>
        </div>
      )}
    </section>
  );
}

/** To the chat, with its model menu open. */
function switchModel(chat: string) {
  openChat(chat);
  let tries = 0;
  const t = window.setInterval(() => {
    const chip = document.querySelector<HTMLButtonElement>(".composer .chip[aria-label=Model]");
    if (chip && useStore.getState().detail?.row.id === chat) chip.click();
    else if (++tries < 40) return;
    window.clearInterval(t);
  }, 100);
}
