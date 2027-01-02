// Percy on the phone: a chat like any other person's, and, behind his name, what he keeps an eye
// on, what he knows, what he did and what he may do. The PC decides everything; this shows it.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { create } from "zustand";
import { native } from "../native";
import { untilWords } from "../../percy/away";
import { LEVEL_ROWS, levelOf } from "../../percy/bounds";
import { BROWSER } from "../../percy/browser";
import { often } from "../../percy/look";
import { named, spoken } from "../../percy/messages";
import { MOSTS } from "../../percy/mind";
import { POINT_MAX } from "../../percy/note";
import { CAPS, MOST_IMAGES, openLabel, PLAN, SECTIONS, type Eye, type LogEntry, type Message, type NotePoint, type PercyState, type PlanView, type Section } from "../../percy/types";
import { Icon } from "../../renderer/components/Icon";
import { modelMenu, useModelList } from "../../renderer/features/Automations";
import { atTime, Bird, Bubble, CAP_OPTIONS, clock, dayOf, DEFAULT, did, dot, LIMITS, mood, Pixels, SMALL, tokens, Typing, when } from "../../renderer/features/Percy";
import { react } from "../../renderer/features/Reactions";
import { api } from "../../renderer/lib/api";
import { dayLabel } from "../../renderer/lib/format";
import { slots } from "../../renderer/lib/slots";
import { useStore } from "../../renderer/lib/store";
import type { Attachment } from "../../shared/types";
import { pickPhotos } from "../photos";
import { session, useBack, usePhone } from "../state";
import { AskSheet, Big, Cell, cls, Group, Header, MenuButton, PageOf, PickCell, Round, Sheet, Small, Switch, useHold, Working } from "./kit";
import { ask, percyUnread, useLive } from "./live";
import { CallBar, CallSheet, startCall } from "./Call";
import { toFix, useMyApps } from "./Connections";
import { useNav } from "./nav";
import { usePlace } from "./Place";
import { openChat } from "./open";
import { Reacting } from "./Reacting";

const toast = (text: string, ok = false) => useStore.getState().toast({ text, icon: ok ? "check" : "alert" });
const orSay = (p: Promise<unknown>, what = "That couldn’t be saved") => void p.catch(() => toast(what));
const push = useNav.getState().push;

export const PercyPixels = ({ size = 1.5 }: { size?: number }) => <Pixels px={SMALL} w={16} x0={0} y0={0} cols={16} rows={16} size={size} />;

/** The tab: his chat, or how to get him. */
export function PercyTab({ shown }: { shown: boolean }) {
  const s = useLive((x) => x.percy);
  const here = useLive((x) => x.percyHere);
  const { state } = usePhone();
  if (!s)
    return (
      <section className="ph-page root" aria-label="Percy">
        <Header left={<MenuButton />} />
        <div className="ph-empty">
          <PercyPixels size={4} />
          {here === false ? (
            <>
              <h2>Percy needs a newer Pigeon</h2>
              <p>Update Pigeon on your PC, then he’s here too.</p>
            </>
          ) : state?.current ? (
            <h2>One moment…</h2>
          ) : (
            <>
              <h2>Percy is on your PC</h2>
              <p>Turn one on and he’s back.</p>
            </>
          )}
        </div>
      </section>
    );
  return s.settings.on ? <Chat s={s} shown={shown} /> : <Intro s={s} />;
}

function Intro({ s }: { s: PercyState }) {
  const [busy, setBusy] = useState(false);
  return (
    <section className="ph-page root" aria-label="Percy">
      <Header left={<MenuButton />} />
      <div className="ph-scroll">
        <div className="ph-hello">
          <Bird size={3} centred />
          <h2>Percy keeps an eye on your chats</h2>
          <p>He watches them, gets stuck ones going, carries on after a limit, and writes to you when he thinks you’d want to know.</p>
        </div>
        <Group>
          <Cell icon="wrench" title="By himself" sub="Restarts, retries and carries on with chats that got stuck." />
          <Cell icon="circle-alert" title="Asks you first" sub="Starting new work, changing code, or sending anything." />
          <Cell icon="shield-check" title="Never" sub="Pays for anything, or sees passwords and keys." />
        </Group>
      </div>
      <div className="ph-foot">
        <Big
          kind="accent"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void api.percy.set({ on: true, model: s.settings.model, cap: s.settings.cap }).catch(() => toast("He couldn’t be turned on")).finally(() => setBusy(false));
          }}
        >
          Turn on Percy
        </Big>
      </div>
    </section>
  );
}

/** Is his chat really on the screen? (Then what he says is read, and isn't a notification.) */
function useOpen(shown: boolean) {
  useEffect(() => {
    if (!shown) return;
    const s = session();
    if (!s) return;
    // The PC that was told it's open: that one has to hear when it no longer is.
    let told: string | null = null;
    const closed = () => {
      if (told) void s.callOn(told, "phone:percyOpen", [false]).catch(() => {});
      told = null;
    };
    const say = (again = false) => {
      const here = document.visibilityState === "visible" ? s.state.current : null;
      if (told !== here) closed();
      if (!here || (told === here && !again)) return;
      if (!told) void native?.clear({ percy: true }).catch(() => {});
      told = here;
      void s.whenReady(20_000).then(() => told === here && s.callOn(here, "phone:percyOpen", [true])).catch(() => {});
    };
    const look = () => say();
    // (A PC that lost sight of this phone forgot: after a gap it hears again.)
    const again = () => say(true);
    say();
    document.addEventListener("visibilitychange", look);
    window.addEventListener("app:resync-chat", again);
    const off = s.onState(look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("app:resync-chat", again);
      off();
      closed();
    };
  }, [shown]);
}

const joins = (a: Message | undefined, b: Message | undefined) => !!a && !!b && ![a.kind, b.kind].some((k) => k === "you" || k === "status" || k === "call") && dayOf(a.at) === dayOf(b.at) && b.at - a.at < 5 * 60_000;

/** The reaction on one bubble of his, tapped: the chat below opens the choice. */
let openReaction: (id: string, n: number) => void = () => {};
slots.react = (id, n) => openReaction(id, n);

/** Away from the app for longer than this: his chat opens afresh. */
const BACK_MS = 60_000;
const atEnd = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 60;

/** Yours shows at once; the PC, which keeps it, is a moment away. */
function useReacting(s: PercyState) {
  const [soon, setSoon] = useState<{ id: string; n: number; emoji: string | null } | null>(null);
  const yours = (id: string, n: number) => s.reactions?.[id]?.find((r) => r.by === "you" && r.n === n)?.emoji ?? null;
  const there = !soon || yours(soon.id, soon.n) === soon.emoji;
  useEffect(() => void (there && setSoon(null)), [there]);
  const put = (id: string, n: number, emoji: string | null) => {
    const mine = { id, n, emoji };
    setSoon(mine);
    void react(id, n, emoji).then((ok) => ok || setSoon((now) => (now === mine ? null : now)));
  };
  if (there || !s.reactions) return { s, yours, put };
  const others = (s.reactions[soon.id] ?? []).filter((r) => r.by !== "you" || r.n !== soon.n);
  return { s: { ...s, reactions: { ...s.reactions, [soon.id]: soon.emoji ? [...others, { id: soon.id, n: soon.n, by: "you" as const, emoji: soon.emoji, at: Date.now() }] : others } }, yours, put };
}

function Chat({ s: kept, shown }: { s: PercyState; shown: boolean }) {
  const { s, yours, put } = useReacting(kept);
  const [on, setOn] = useState<{ el: HTMLElement; id: string; n: number } | null>(null);
  const choose = (el: HTMLElement | null | undefined) => el && setOn({ el, id: el.closest<HTMLElement>("[data-m]")!.dataset.m!, n: Number(el.dataset.n) });
  openReaction = (id, n) => choose(box.current?.querySelector<HTMLElement>(`[data-m="${CSS.escape(id)}"] .percy-bubble[data-n="${n}"]`));
  // Holding one of his bubbles (from a PC that knows reactions).
  const under = useRef<HTMLElement | null>(null);
  const hold = useHold(() => choose(under.current));
  const bubbleOf = (e: React.SyntheticEvent) => (s.reactions ? (e.target as HTMLElement).closest<HTMLElement>(".percy-bubble[data-n]") : null);
  useOpen(shown);
  const { state } = usePhone();
  /** No PC to think for him, or to call through. */
  const away = !state?.current;
  const { line, look } = away ? { line: "None of your PCs is on", look: "sleep" as const } : mood(s);
  const [asking, setAsking] = useState(false);
  const at = useStore((x) => x.percyAt);
  const box = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [calls, setCalls] = useState(false);
  const [old] = useState(() => new Set(s.messages.map((m) => m.id)));
  const [lit, setLit] = useState<string | null>(null);
  /** His chat has come up: what was new then, if anything (being here reads it). */
  const [came, setCame] = useState<{ firstNew: string | null }>({ firstNew: null });
  const { firstNew } = came;
  const last = s.messages.at(-1);
  const end = () => stick.current && box.current && (box.current.scrollTop = box.current.scrollHeight);
  useLayoutEffect(() => {
    if (last?.kind === "you") stick.current = true;
    end();
  }, [last?.id, s.busy]);
  // Each time it comes up (the tabs stay as they were while you are elsewhere), and when you are back
  // after a while: at what is new, else at the end.
  const arrive = useRef(() => {});
  arrive.current = () => setCame({ firstNew: percyUnread(s)[0]?.id ?? null });
  useLayoutEffect(() => {
    if (!shown) return;
    arrive.current();
    let left = 0;
    const look = () => {
      if (document.visibilityState !== "visible") left = Date.now();
      else if (left && Date.now() - left > BACK_MS) arrive.current();
    };
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [shown]);
  useLayoutEffect(() => {
    const el = box.current!;
    stick.current = true;
    end();
    const first = came.firstNew && el.querySelector<HTMLElement>(`[data-m="${CSS.escape(came.firstNew)}"]`);
    if (!first) return;
    // (Below him, his name and the fade under them, which lie over the chat. What is new and short shows whole, at the end.)
    const above = first.getBoundingClientRect().top - top.current!.getBoundingClientRect().bottom - 28;
    if (above < 0) el.scrollTop += above;
    stick.current = atEnd(el);
  }, [came]);
  useLayoutEffect(() => {
    // His bubbles come one by one, and the keyboard takes its room: the end stays in sight.
    // (What is said runs on behind him and behind the message box, which has as many lines as you write.)
    const fit = () => {
      box.current!.style.setProperty("--head", `${top.current!.offsetHeight}px`);
      box.current!.style.setProperty("--foot", `${foot.current!.offsetHeight}px`);
      end();
    };
    fit();
    const ro = new ResizeObserver(fit);
    for (const el of [column, box, top, foot]) ro.observe(el.current!);
    return () => ro.disconnect();
  }, []);
  // A notification or "Needs you" asked for one message: to it, marked for a moment.
  useEffect(() => {
    if (!at || !shown || !s.messages.some((m) => m.id === at.id)) return;
    stick.current = false;
    box.current?.querySelector(`[data-m="${CSS.escape(at.id)}"]`)?.scrollIntoView({ block: "center" });
    setLit(at.id);
    const t = setTimeout(() => (setLit(null), useStore.setState({ percyAt: null })), 2400);
    return () => clearTimeout(t);
  }, [at?.id, at?.n, shown]);
  useEffect(() => {
    if (!calls) return;
    const t = setTimeout(() => setCalls(false), 4000);
    return () => clearTimeout(t);
  }, [calls]);
  const closeOn = useCallback(() => setOn(null), []);
  const cap = s.settings.cap;
  const links = (e: React.MouseEvent) => {
    // (The lift after a hold is no tap on a link.)
    if (hold.held() && bubbleOf(e)) return e.preventDefault();
    const id = /^chat:([\w-]+)$/.exec((e.target as HTMLElement).closest?.("a")?.getAttribute("href") ?? "")?.[1];
    if (!id) return;
    e.preventDefault();
    openChat(id);
  };
  return (
    <section className="ph-page root ph-percy" aria-label="Chat with Percy">
      <div className="ph-percytop" ref={top}>
        <Header left={<MenuButton />} right={<Round icon="phone" label="Call Percy" off={away} onClick={() => (away ? setCalls(true) : startCall(s) && setAsking(true))} />} />
        <div className="who">
          <Bird name={look} size={2} live centred />
          <button type="button" className="name" aria-label="About Percy" onClick={() => push({ k: "percy" }, "percy")}>
            Percy
            <Icon name="chevron-right" size={14} />
          </button>
          <span className="doing ellipsis" role="status">
            {line}
          </span>
        </div>
      </div>
      <div
        className="ph-scroll talk"
        ref={box}
        onClick={links}
        onScroll={(e) => {
          stick.current = atEnd(e.currentTarget);
        }}
      >
        <div
          className={cls("percy-column", !!s.reactions && "reacts")}
          ref={column}
          aria-live="polite"
          {...hold.on}
          onPointerDown={(e) => (under.current = bubbleOf(e)) && hold.on.onPointerDown(e)}
          onContextMenu={(e) => bubbleOf(e) && e.preventDefault()}
        >
          {s.messages.map((m, i) => (
            <div key={m.id} data-m={m.id} className={cls("percy-msg", lit === m.id && "lit", joins(s.messages[i - 1], m) && "joined")}>
              {(i === 0 || dayOf(s.messages[i - 1].at) !== dayOf(m.at)) && <div className="percy-day">{dayLabel(dayOf(m.at))}</div>}
              {m.id === firstNew && i > 0 && <div className="percy-new">New</div>}
              <Bubble m={m} s={s} typed={!old.has(m.id)} more={joins(m, s.messages[i + 1])} />
            </div>
          ))}
          {!s.messages.length && <p className="ph-none">Say hello, or ask him what’s going on.</p>}
          {s.busy && (
            <div className="percy-busy" role="status" aria-label={s.busy}>
              <Typing />
            </div>
          )}
        </div>
      </div>
      <div className="ph-write" ref={foot}>
        {calls && (
          <div className="ph-toast" role="status">
            <span className="text">
              <span className="t">Percy can’t pick up</span>
              <span className="s">None of your PCs is on right now.</span>
            </span>
          </div>
        )}
        {cap > 0 && s.used.today >= cap && <p className="ph-cap">He has used today’s {tokens(cap)} tokens and answers again tomorrow.</p>}
        <CallBar />
        <Write />
      </div>
      {asking && <CallSheet s={s} onClose={() => setAsking(false)} />}
      {on && <Reacting bubble={on.el} now={yours(on.id, on.n)} pick={(emoji) => put(on.id, on.n, emoji)} onClose={closeOn} />}
    </section>
  );
}

/** What you are writing to him (it stays while you are elsewhere in the app). */
const useDraft = create<{ text: string; photos: Attachment[]; sending: boolean }>(() => ({ text: "", photos: [], sending: false }));

/** With photos it takes a moment: it all stays in the box until it is there, and if it doesn't get there. */
async function sendPhotos(text: string, photos: Attachment[]) {
  const before = new Set(useLive.getState().percy?.messages.map((m) => m.id));
  // (It may be there although the PC's word on it got lost on the way back.)
  const arrived = () => !!useLive.getState().percy?.messages.some((m) => m.kind === "you" && !before.has(m.id) && m.text === text && m.images?.length === photos.length);
  useDraft.setState({ sending: true });
  let ok = false;
  let cutOff = true;
  for (let tries = 0; cutOff && tries < 3; tries++) {
    cutOff = false;
    const offs: (() => void)[] = [];
    ok = await Promise.race([
      api.percy.write(text, photos),
      new Promise<void>((r) => offs.push(useLive.subscribe(() => arrived() && r()))),
      // The connection went and came back: what was on its way then never answers. Once the PC has
      // said what his chat has now, it is there, or it has to go again.
      new Promise<void>((_, no) => {
        const back = () =>
          void api.percy.state().then((percy) => {
            useLive.setState({ percy });
            setTimeout(() => ((cutOff = !arrived()), no()), 1500);
          }, () => {});
        window.addEventListener("app:resync-chat", back);
        offs.push(() => window.removeEventListener("app:resync-chat", back));
      }),
    ]).then(() => true, arrived);
    offs.forEach((f) => f());
  }
  useDraft.setState(ok ? { text: "", photos: [], sending: false } : { sending: false });
  if (!ok) toast("That didn’t reach your PC. Try again.");
}

function Write() {
  const { text, photos, sending } = useDraft();
  const setText = (t: string) => useDraft.setState({ text: t });
  const area = useRef<HTMLTextAreaElement>(null);
  const [reading, setReading] = useState(false);
  const left = MOST_IMAGES - photos.length;
  useLayoutEffect(() => {
    const el = area.current!;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [text]);
  const send = () => {
    const t = text.trim();
    if (!ready) return;
    if (photos.length) return void sendPhotos(t, photos);
    setText("");
    void api.percy.write(t).catch(() => {
      setText(useDraft.getState().text || t);
      toast("That didn’t reach your PC. Try again.");
    });
  };
  const add = async () => {
    if (left <= 0) return toast(`${MOST_IMAGES} pictures at a time`);
    setReading(true);
    const more = await pickPhotos(left).catch(() => []);
    setReading(false);
    if (more.length) useDraft.setState((d) => ({ photos: [...d.photos, ...more].slice(0, MOST_IMAGES) }));
  };
  const ready = !sending && !reading && (!!text.trim() || photos.length > 0);
  return (
    <div className="ph-pill">
      {photos.length > 0 && (
        <div className={cls("photos", sending && "sending")} role="group" aria-label="Photos to send">
          {photos.map((p, i) => (
            <span key={`${i}${p.data.length}`}>
              <img src={`data:${p.mediaType};base64,${p.data}`} alt={p.name} />
              {!sending && (
                <button type="button" aria-label={`Remove photo ${i + 1}`} onPointerDown={(e) => e.preventDefault()} onClick={() => useDraft.setState({ photos: photos.filter((x) => x !== p) })}>
                  <i>
                    <Icon name="x" size={12} strokeWidth={2.5} />
                  </i>
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      <button type="button" className="add" aria-label="Add photos" disabled={sending || reading} onPointerDown={(e) => e.preventDefault()} onClick={() => void add()}>
        {reading ? <Working size={18} /> : <Icon name="plus" size={22} />}
      </button>
      <textarea ref={area} rows={1} value={text} readOnly={sending} onChange={(e) => setText(e.target.value)} placeholder="Ask Percy anything" aria-label="Message Percy" />
      <button type="button" className={cls("go", ready && "ready")} aria-label={sending ? "Sending" : "Send"} disabled={!ready} onPointerDown={(e) => e.preventDefault()} onClick={send}>
        {sending ? <Working size={20} /> : <Icon name="arrow-up" size={20} />}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- about him

function Loaded({ title, children }: { title: string; children: (s: PercyState) => ReactNode }) {
  const s = useLive((x) => x.percy);
  return s ? <>{children(s)}</> : <PageOf title={title}><p className="ph-none">He shows when a PC is on.</p></PageOf>;
}

const today = (s: PercyState) => s.log.filter((e) => dayOf(e.at) === dayOf(Date.now())).length;

export function PercyAbout() {
  return <Loaded title="Percy">{(s) => <About s={s} />}</Loaded>;
}
function About({ s }: { s: PercyState }) {
  const pop = useNav((x) => x.pop);
  useBack(useCallback(pop, [pop]));
  const apps = useMyApps();
  const whereOn = usePlace().on;
  const [mute, setMute] = useState(false);
  const muted = !!s.snoozedUntil && s.snoozedUntil > Date.now();
  const eyes = s.eyes.filter((e) => e.state === "on").length;
  const need = Array.isArray(apps) ? toFix(apps) : 0;
  const { look, line } = mood(s);
  const quiet = (hours: number | null) => {
    const t = new Date();
    if (hours) t.setHours(t.getHours() + hours);
    else {
      t.setDate(t.getDate() + 1);
      t.setHours(8, 0, 0, 0);
    }
    orSay(api.percy.snooze(t.getTime()));
    setMute(false);
  };
  return (
    <section className="ph-page" aria-label="Percy">
      <Header left={<Round icon="arrow-left" size={22} label="Back" onClick={pop} />} />
      <div className="ph-scroll">
        <div className="ph-hello about">
          <Bird name={look} size={3} live centred />
          <h2>Percy</h2>
          <p>{s.watch.pc && !muted ? `On ${s.watch.pc}. ${line.replace(` from ${s.watch.pc}`, "")}.` : `${line}.`}</p>
          <div className="tiles">
            <button type="button" onClick={() => (muted ? orSay(api.percy.snooze(null)) : setMute(true))}>
              <Icon name="bell" size={20} />
              {muted ? "Unmute" : "Mute"}
            </button>
            <button type="button" onClick={pop}>
              <Icon name="message-square" size={20} />
              Chat
            </button>
          </div>
        </div>
        <Group>
          <Cell icon="eye" title="Keeping an eye on" value={eyes || "Nothing yet"} end="go" onClick={() => push({ k: "percy-eyes" })} />
          <Cell icon="book-open" title="What he knows" value={s.note.length || "Nothing yet"} end="go" onClick={() => push({ k: "percy-knows" })} />
          <Cell icon="history" title="Log" value={today(s) ? `${today(s)} today` : undefined} end="go" onClick={() => push({ k: "percy-log" })} />
        </Group>
        <Group>
          <Cell icon="shield" title="Permissions" value={levelOf(s.bounds.level).label} end="go" onClick={() => push({ k: "percy-bounds" })} />
          <Cell icon="plug" title="Connections" value={need ? `${need} to fix` : undefined} end="go" onClick={() => push({ k: "connections" })} />
          <Cell icon="phone" title="Calls" end="go" onClick={() => push({ k: "percy-calls" })} />
          {native && <Cell icon="map-pin" title="Location" value={whereOn ? "On" : "Off"} end="go" onClick={() => push({ k: "percy-place" })} />}
          <Cell icon="settings" title="Settings" end="go" onClick={() => push({ k: "percy-settings" })} />
        </Group>
      </div>
      {mute && (
        <Sheet title="Mute Percy" sub="He keeps watching, and stays quiet." onClose={() => setMute(false)}>
          <Group>
            <Cell title="For an hour" onClick={() => quiet(1)} />
            <Cell title="Until tomorrow, 08:00" onClick={() => quiet(null)} />
          </Group>
        </Sheet>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- his list

export const PercyEyes = () => <Loaded title="Keeping an eye on">{(s) => <Eyes s={s} />}</Loaded>;
function Eyes({ s }: { s: PercyState }) {
  const [drop, setDrop] = useState<{ id: string; what: string; once?: boolean } | null>(null);
  const moments = s.moments ?? [];
  const on = s.eyes.filter((e) => e.state === "on");
  const stopped = s.eyes.filter((e) => e.state === "stopped").slice(0, 20);
  const row = (e: Eye) => {
    const live = e.state === "on";
    const noted = live && !!e.noted && e.noted.at === e.lastAt;
    return (
      <Cell
        key={e.id}
        lead={<span className="lead top"><span className={`ph-mark ${!live ? "" : noted ? "bad" : "good"}`} role="img" aria-label={!live ? "He stopped looking" : noted ? "He noticed something" : "Nothing to note"} /></span>}
        title={named(e.what, s.chats)}
        sub={
          <>
            {named(live ? e.why : (e.stopped?.why ?? ""), s.chats)}
            {live && e.found && e.lastAt && <span className="found">{`${when(e.lastAt)}: ${named(e.found, s.chats)}`}</span>}
          </>
        }
        value={live ? often(e.every) : dayLabel(dayOf(e.stopped?.at ?? e.at))}
        onClick={live ? () => setDrop(e) : undefined}
      />
    );
  };
  return (
    <PageOf title="Keeping an eye on" sub="He adds and drops things himself" className="wrap">
      {moments.length > 0 && (
        <Group label="He comes back to">
          {moments.map((m) => (
            <Cell key={m.id} title={named(m.what, s.chats)} value={when(m.at)} onClick={() => setDrop({ id: m.id, what: m.what, once: true })} />
          ))}
        </Group>
      )}
      {on.length > 0 ? <Group label="Now">{on.map(row)}</Group> : !moments.length && <p className="ph-none">Nothing yet. He makes this list himself as he gets to know your work.</p>}
      {stopped.length > 0 && <Group label="He stopped looking at">{stopped.map(row)}</Group>}
      {drop && <AskSheet title={drop.once ? "Remove this?" : "Stop looking at this?"} why={named(drop.what, s.chats)} yes={drop.once ? "Remove" : "Stop looking"} onYes={() => orSay(api.percy.stopEye(drop.id))} onClose={() => setDrop(null)} />}
    </PageOf>
  );
}

// ---------------------------------------------------------------- his log

export const PercyLog = () => <Loaded title="Log">{(s) => <Log s={s} />}</Loaded>;
function Log({ s }: { s: PercyState }) {
  const [busy, setBusy] = useState<string | null>(null);
  const log = [...s.log].sort((a, b) => b.at - a.at).slice(0, 200);
  const days: { day: string; list: LogEntry[] }[] = [];
  for (const e of log) {
    const day = dayOf(e.at);
    if (days.at(-1)?.day !== day) days.push({ day, list: [] });
    days.at(-1)!.list.push(e);
  }
  const tone = { ok: "good", bad: "bad", review: "warn", off: "" } as Record<string, string>;
  return (
    <PageOf title="Log" sub="What he did, and why" className="wrap">
      {!log.length && <p className="ph-none">Nothing yet.</p>}
      {days.map((d) => (
        <Group key={d.day} label={dayLabel(d.day)}>
          {d.list.map((e) => (
            <div key={e.id} className="ph-cell with-lead">
              <span className="lead top">
                <span className={`ph-mark ${tone[dot(e)[0]] ?? ""}`} role="img" aria-label={dot(e)[1]} />
              </span>
              <button type="button" className="text" disabled={!e.chat || !s.chats[e.chat]} onClick={() => openChat(e.chat!)}>
                <span className={cls("t", e.undone && "undone")}>{named(did(e, s.chats), s.chats)}</span>
                <span className="s">{e.chat ? spoken({ id: e.id, tone: "info", text: e.why, chat: e.chat }, s.chats).text : e.why}</span>
              </button>
              <span className="v two">
                {clock(e.at)}
                {e.undone ? (
                  <span>Undone</span>
                ) : (
                  e.undo && (
                    <button
                      type="button"
                      className="ph-link"
                      disabled={busy === e.id}
                      onClick={() => {
                        setBusy(e.id);
                        void api.percy.undo(e.id).then((r) => toast(r.ok ? "Undone" : (r.err ?? "It couldn’t be undone"), r.ok), () => toast("It couldn’t be undone")).finally(() => setBusy(null));
                      }}
                    >
                      Undo
                    </button>
                  )
                )}
              </span>
            </div>
          ))}
        </Group>
      ))}
    </PageOf>
  );
}

// ---------------------------------------------------------------- what he knows

export const PercyKnows = () => <Loaded title="What he knows">{(s) => <Knows s={s} />}</Loaded>;
function Knows({ s }: { s: PercyState }) {
  const [edit, setEdit] = useState<{ p: NotePoint | null; section: Section } | null>(null);
  return (
    <PageOf title="What he knows" sub="What you change stays" className="wrap">
      {SECTIONS.map((sec) => {
        const points = s.note.filter((p) => p.section === sec.key);
        return (
          <Group key={sec.key} label={sec.label}>
            {points.map((p) => (
              <Cell key={p.id} title={named(p.text, s.chats)} sub={[...openLabel(p.open, Date.now()), dayLabel(dayOf(p.at)), p.yours ? "You wrote this" : p.chat ? s.chats[p.chat] : p.from].filter(Boolean).join(" · ")} onClick={() => setEdit({ p, section: sec.key })} />
            ))}
            <Cell title="Add something" quiet icon="plus" onClick={() => setEdit({ p: null, section: sec.key })} />
          </Group>
        );
      })}
      {edit && <PointSheet {...edit} onClose={() => setEdit(null)} />}
    </PageOf>
  );
}
function PointSheet({ p, section, onClose }: { p: NotePoint | null; section: Section; onClose: () => void }) {
  const [text, setText] = useState(p?.text ?? "");
  const save = () => {
    const t = text.trim();
    if (t && t !== p?.text) orSay(api.percy.editPoint(p?.id ?? null, p ? { text: t } : { text: t, section }));
    onClose();
  };
  return (
    <Sheet
      title={p ? "Change it" : SECTIONS.find((x) => x.key === section)!.label}
      sub={p ? undefined : "He keeps to what you write."}
      onClose={onClose}
      foot={
        <>
          {p ? <Big kind="danger" onClick={() => (orSay(api.percy.editPoint(p.id, null)), onClose())}>Delete</Big> : <Big onClick={onClose}>Cancel</Big>}
          <Big kind="accent" disabled={!text.trim()} onClick={save}>
            Save
          </Big>
        </>
      }
    >
      <div className="ph-field">
        <textarea rows={3} maxLength={POINT_MAX} value={text} aria-label="What he knows" autoFocus={!p} onChange={(e) => setText(e.target.value)} />
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- how far he may go

export const PercyBounds = () => <Loaded title="Permissions">{(s) => <Bounds s={s} />}</Loaded>;
function Bounds({ s }: { s: PercyState }) {
  const { bounds, orders, away } = s;
  const [gone, setGone] = useState<{ text: string; run: () => Promise<unknown> } | null>(null);
  const limit = (n: string) => (Object.hasOwn(bounds.apps, n) && bounds.apps[n]) || "same";
  const set = (c: Parameters<typeof api.percy.setBounds>[0]) => void api.percy.setBounds(c).then((ok) => !ok && toast("That couldn’t be saved"), () => toast("That couldn’t be saved"));
  const app = (name: string, label = name) => <PickCell key={name} title={label} value={limit(name)} options={LIMITS} onPick={(v) => set({ app: { name, limit: v === "same" ? null : v } })} />;
  return (
    <PageOf title="Permissions" sub="Only you can change this page" className="wrap">
      <Group label="How much he may do">
        <div role="radiogroup" aria-label="How much he may do" className="ph-list">
          {LEVEL_ROWS.map((l) => (
            <button key={l.key} type="button" role="radio" aria-checked={bounds.level === l.key} className="ph-cell" onClick={() => bounds.level !== l.key && set({ level: l.key })}>
              <span className="text">
                <span className="t">{l.label}</span>
                <span className="s">{l.text}</span>
              </span>
              {bounds.level === l.key && <Icon name="check" size={18} className="end check" />}
            </button>
          ))}
        </div>
      </Group>
      <Group label="The browser and apps">
        {app(BROWSER, "The browser")}
        <Cell title="Your apps" sub="What he may do in each" end="go" onClick={() => push({ k: "connections" })} />
      </Group>
      <Group label="What you’ve told him" note="He never sees passwords or keys.">
        {away && <Cell title={away.text} sub={`While you’re away${away.until === null ? "" : `, until ${untilWords(away.until)}`}`} trailing={<Small onClick={() => setGone({ text: away.text, run: () => api.percy.endAway("page") })}>Remove</Small>} />}
        {orders.map((o) => (
          <Cell key={o.id} title={o.text} sub={`Since ${dayLabel(dayOf(o.at)).replace(/^(Today|Yesterday)$/, (d) => d.toLowerCase())}`} trailing={<Small label={`Remove: ${o.text}`} onClick={() => setGone({ text: o.text, run: () => api.percy.forgetOrder(o.id) })}>Remove</Small>} />
        ))}
        {!away && !orders.length && <Cell title="Nothing yet" sub="Tell him in his chat what he should always do. He reads it back to you first." quiet />}
      </Group>
      {gone && <AskSheet title="Take this back?" why={gone.text} yes="Remove" onYes={() => orSay(gone.run())} onClose={() => setGone(null)} />}
    </PageOf>
  );
}

// ---------------------------------------------------------------- his settings

const KIND = { paid: "Paid", free: "Free", unknown: "Not known" } as const;
export const PercySettingsPage = () => <Loaded title="Settings">{(s) => <Settings s={s} />}</Loaded>;
function Settings({ s }: { s: PercyState }) {
  const p = s.settings;
  const models = useModelList();
  const menu = modelMenu(models, p.model ?? DEFAULT);
  const [off, setOff] = useState(false);
  const [plans, setPlans] = useState<PlanView[] | null>(null);
  const kinds = JSON.stringify(p.plans);
  useEffect(() => {
    let live = true;
    void api.percy.plans().then((x) => live && setPlans(x), () => {});
    return () => void (live = false);
  }, [kinds]);
  const caps = CAPS.includes(p.cap) ? CAP_OPTIONS : [{ value: p.cap, label: `${tokens(p.cap)} tokens` }, ...CAP_OPTIONS];
  return (
    <PageOf title="Percy’s settings" sub="For this workspace" className="wrap">
      <Group>
        <Cell title="Percy is on" trailing={<Switch label="Percy is on" on onChange={() => setOff(true)} />} />
        <PickCell
          title="Model"
          value={p.model === null ? DEFAULT : menu.value}
          options={[{ value: DEFAULT, label: "Default" }, ...menu.options.filter((o) => o.value !== DEFAULT && o.value !== "default").map((o) => ({ value: o.value, label: o.label }))]}
          onPick={(v) => orSay(api.percy.set({ model: v === DEFAULT ? null : v }))}
        />
        <PickCell title="Daily cap" sub={`${tokens(s.used.today)} used today`} value={p.cap} options={caps} onPick={(cap) => orSay(api.percy.set({ cap }))} />
        <PickCell title="Most messages a day" sub="The ones he starts himself" value={p.most} options={[...new Set([...MOSTS, p.most])].sort((a, b) => a - b).map((n) => ({ value: n, label: String(n) }))} onPick={(most) => orSay(api.percy.set({ most }))} />
      </Group>
      <Group label="When you’re away" note="He writes to this phone. Telegram is another way to reach you, set up on your PC.">
        {s.phone.step === "on" && <PickCell title="Telegram" value={s.telegram === false ? "off" : "on"} options={[{ value: "off", label: "Off", hint: "He writes to you in this app" }, { value: "on", label: "On", hint: `Also through @${s.phone.to.bot}` }]} onPick={(v) => orSay(ask("percy:telegram", v === "on"))} />}
        <Cell title={`Keep ${s.watch.pc ?? "this PC"} awake`} sub="Only while it’s plugged in" trailing={<Switch label="Keep the PC awake" on={s.awake} onChange={(on) => orSay(api.percy.setAwake(on))} />} />
      </Group>
      {plans && plans.length > 0 && (
        <Group label="Your plans">
          {plans.map((x) => {
            const at = x.resetsAt ? Date.parse(x.resetsAt) : NaN;
            return x.signedIn === false ? (
              <Cell key={x.company} title={PLAN[x.company]} sub="Signed out" />
            ) : (
              <PickCell
                key={x.company}
                title={`${PLAN[x.company]}${x.name && x.name.toLowerCase() !== "free" ? ` ${x.name.replace(/^./, (c) => c.toUpperCase())}` : ""}`}
                sub={x.left === null ? undefined : `${100 - x.left}% used.${at > Date.now() ? ` Resets ${atTime(at)}.` : ""}`}
                value={x.corrected ? x.kind : "auto"}
                display={KIND[x.kind]}
                options={[
                  { value: "auto", label: "As the company says" },
                  { value: "paid", label: "Paid" },
                  { value: "free", label: "Free" },
                ]}
                onPick={(v) => {
                  const { [x.company]: _, ...rest } = p.plans;
                  orSay(api.percy.set({ plans: v === "auto" ? rest : { ...rest, [x.company]: v as "paid" | "free" } }));
                }}
              />
            );
          })}
        </Group>
      )}
      {off && (
        <AskSheet
          title="Turn off Percy?"
          why="He stops watching your chats, on all your PCs. What he wrote stays here."
          yes="Turn off"
          no="Keep him on"
          onYes={() => {
            orSay(api.percy.set({ on: false }));
            useNav.setState((n) => ({ pages: { ...n.pages, percy: [] } }));
          }}
          onClose={() => setOff(false)}
        />
      )}
    </PageOf>
  );
}
