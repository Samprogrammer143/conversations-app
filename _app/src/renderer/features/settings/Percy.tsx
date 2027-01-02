// Settings > Percy (Figma F1 to F4): whether he's on, how far he may go, when he writes or rings, and
// how he looks on the taskbar. What he knows, keeps an eye on and did stay with him, under his name.

import { useEffect, useState } from "react";
import { LEVEL_ROWS, levelOf, MOST_ORDERS, ORDER_MAX } from "../../../percy/bounds";
import { untilWords } from "../../../percy/away";
import { BROWSER } from "../../../percy/browser";
import { VOICES } from "../../../percy/calls";
import { MOSTS } from "../../../percy/mind";
import type { PercyState } from "../../../percy/types";
import type { PetInfo } from "../../../pet/settings.ts";
import type { ShowKey } from "../../../pet/state.ts";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { AppTile } from "../../components/AppTile";
import { Button, Toggle } from "../../components/controls";
import { Icon } from "../../components/Icon";
import { Picker } from "../../components/Picker";
import { api } from "../../lib/api";
import { dayLabel, time24 } from "../../lib/format";
import { isMac } from "../../lib/keys";
import { pcWord } from "../../lib/platform";
import { CapPicker, dayOf, ModelPicker, tokens, usePercy, VOICE_OPTIONS } from "../Percy";
import { AddLink, Dialog, errorText, Field, Group, LinkRow, Row, Sub, useNav } from "./parts";

export function PercySettings() {
  const s = usePercy();
  const pet = usePet();
  const nav = useNav();
  if (s === undefined) return null;
  if (s === null) return <div className="s-detail" role="alert">Percy couldn’t start. Your chats work as always, and he’s back the next time Pigeon starts.</div>;
  if (nav.sub === "taskbar" && pet) return <Taskbar info={pet.info} set={pet.set} />;
  if (nav.sub === "permissions") return <Permissions s={s} />;
  if (nav.sub === "messages") return <Messages s={s} />;
  return <Front s={s} pet={pet?.info ?? null} />;
}

function Front({ s, pet }: { s: PercyState; pet: PetInfo | null }) {
  const nav = useNav();
  const [off, setOff] = useState(false);
  const p = s.settings;
  const from = new Date();
  from.setDate(from.getDate() - 6);
  const week = s.used.days.filter((d) => d.day >= dayOf(from.getTime())).reduce((n, d) => n + d.tokens, 0);
  const size = { small: "Small", medium: "Medium", large: "Large" };
  return (
    <>
      <Group>
        <Row label={p.on ? "Percy is on" : "Percy is off"} detail="Looks after your chats, and tells you what needs you.">
          <Toggle label="Percy is on" checked={p.on} onChange={(on) => (on ? void api.percy.set({ on }) : setOff(true))} />
        </Row>
      </Group>
      {p.on && (
        <>
          <Group>
            <LinkRow label="Permissions" detail="What he does by himself, and what he asks you first." value={levelOf(s.bounds.level).label} onClick={() => nav.open("permissions")} />
            <LinkRow label="Messages and calls" detail="When he writes to you, and whether he may ring your phone." onClick={() => nav.open("messages")} />
          </Group>
          <Group title="Usage">
            <Row label="Model" detail="Runs on your own plans.">
              <ModelPicker value={p.model} onChange={(model) => void api.percy.set({ model })} />
            </Row>
            <Row label="Daily cap" detail={`${tokens(s.used.today)} used today, ${tokens(week)} in the last 7 days. He stays inside this.`}>
              <CapPicker value={p.cap} onChange={(cap) => void api.percy.set({ cap })} />
            </Row>
          </Group>
        </>
      )}
      {(p.on || (pet && !isMac())) && (
        <Group title={`On this ${pcWord()}`} note={`${p.on && !isMac() ? "These two are" : "This is"} for this ${pcWord()} only.${s.shared ? "" : " Everything else is the same on all your PCs."}`}>
          {!isMac() && (pet ? <LinkRow label="On the taskbar" detail={pet.settings.on ? `On. ${size[pet.settings.size]}, on ${pet.settings.screen === null ? "the main screen" : (pet.screens.find((x) => x.id === pet.settings.screen)?.label ?? "another screen")}.` : "Off."} onClick={() => nav.open("taskbar")} /> : <Row label="On the taskbar" detail="He couldn’t start there." />)}
          {p.on && (
            <Row label={`Keep this ${pcWord()} awake`} detail="So he can keep looking while you’re away. Only while it’s plugged in.">
              <Toggle label={`Keep this ${pcWord()} awake`} checked={s.awake} onChange={(on) => void api.percy.setAwake(on)} />
            </Row>
          )}
        </Group>
      )}
      {off && (
        <ConfirmSheet
          c={{ title: "Turn off Percy?", why: `He stops watching your chats${s.shared ? "" : ", on all your PCs"}. Chats that wait for a limit no longer resume through him. What he wrote stays here.`, confirm: "Turn off", keep: "Keep him on" }}
          close={(yes) => {
            setOff(false);
            if (yes) void api.percy.set({ on: false });
          }}
        />
      )}
    </>
  );
}

// ------------------------------------------------------------------ Permissions

/** Only your clicks here change any of this: he has no way to it. */
function Permissions({ s }: { s: PercyState }) {
  const { bounds, orders } = s;
  const nav = useNav();
  const [error, setError] = useState<string | null>(null);
  const [webOff, setWebOff] = useState(false);
  const [adding, setAdding] = useState<"app" | "rule" | null>(null);
  const [rule, setRule] = useState<string | null>(null);
  useEffect(() => void api.percy.browser().then((why) => setWebOff(!!why), () => {}), []);
  const failed = () => setError("That couldn’t be saved.");
  const set = (change: Parameters<typeof api.percy.setBounds>[0]) => (setError(null), void api.percy.setBounds(change).then((ok) => !ok && failed(), failed));
  const limited = Object.entries(bounds.apps).sort(([a], [b]) => a.localeCompare(b));
  const open = orders.find((o) => o.id === rule);
  return (
    <Sub title="Permissions">
      {error && <div className="s-detail" role="alert">{error}</div>}
      <Group title="How much he does by himself">
        <div role="radiogroup" aria-label="How much he does by himself">
          {LEVEL_ROWS.map((l) => (
            <button key={l.key} type="button" role="radio" className="s-row s-link" aria-checked={bounds.level === l.key} onClick={() => bounds.level !== l.key && set({ level: l.key })}>
              <div className="s-text s-wide">
                <div className="s-label">{l.label}</div>
                <div className="s-detail">{l.text}</div>
              </div>
              {bounds.level === l.key && <Icon name="check" size={14} className="s-check" />}
            </button>
          ))}
        </div>
      </Group>
      <Group title="Except in" action={<AddLink onClick={() => setAdding("app")}>Add app</AddLink>} note={limited.length ? "Asks first: he looks, and any change waits for your yes. Never: he doesn’t look either." : undefined}>
        {limited.map(([name, limit]) => (
          <Row key={name} icon={<AppTile name={name} />} label={name} detail={name === BROWSER && webOff ? "Models can’t use the built-in browser now. That is in Browser." : undefined}>
            <Picker
              label={`What he may do in ${name}`}
              value={limit as string}
              options={[{ value: "look", label: name === BROWSER ? "Look only" : "Asks first" }, { value: "never", label: "Never" }, { value: "same", label: "Same as the rest" }]}
              onChange={(v) => set({ app: { name, limit: v === "same" ? null : (v as "look" | "never") } })}
            />
          </Row>
        ))}
        {!limited.length && <Row label={<span className="s-none">Nothing: the same everywhere</span>} />}
      </Group>
      <Group title="Your rules" action={<AddLink disabled={orders.length >= MOST_ORDERS} onClick={() => setAdding("rule")}>Add rule</AddLink>}>
        {s.away && (
          <Row label={<span className="s-wrap">{s.away.text}</span>} detail={`While you’re away${s.away.until === null ? "" : `, until ${untilWords(s.away.until)}`}.`}>
            <Button onClick={() => void api.percy.endAway("page")}>End</Button>
          </Row>
        )}
        {orders.map((o) => (
          <LinkRow key={o.id} label={`“${o.text}”`} onClick={() => setRule(o.id)} />
        ))}
        {!s.away && !orders.length && <Row label={<span className="s-none">None yet</span>} detail="Things he always does, or never. You can tell him in his chat, too." />}
      </Group>
      <Group title="Spending" note="Percy never sees your passwords or keys, and only you can change this page.">
        <Row off label="Add a card" detail="So Percy can pay for things you approve.">
          <span className="s-value">Coming soon</span>
        </Row>
      </Group>
      {adding === "app" && <AddApp has={Object.keys(bounds.apps)} close={(name) => (setAdding(null), name && set({ app: { name, limit: "look" } }))} connections={() => nav.go("connections")} />}
      {adding === "rule" && <AddRule close={() => setAdding(null)} />}
      {open && (
        <Dialog
          title="Your rule"
          close={() => setRule(null)}
          buttons={
            <>
              <Button kind="danger" type="button" onClick={() => (setRule(null), void api.percy.forgetOrder(open.id))}>Remove rule</Button>
              <Button kind="primary" type="button" data-first onClick={() => setRule(null)}>Done</Button>
            </>
          }
        >
          <p className="selectable">{`“${open.text}”`}</p>
          <p className="s-detail">{`He keeps to it since ${/^(today|yesterday)$/i.test(dayLabel(dayOf(open.at))) ? dayLabel(dayOf(open.at)).toLowerCase() : dayLabel(dayOf(open.at))}, until you remove it.`}</p>
        </Dialog>
      )}
    </Sub>
  );
}

function AddApp({ has, close, connections }: { has: string[]; close: (name?: string) => void; connections: () => void }) {
  const [apps, setApps] = useState<string[] | null>(null);
  useEffect(() => void api.percy.apps().then((a) => setApps(a.map((x) => x.name)), () => setApps([])), []);
  const left = [BROWSER, ...(apps ?? []).filter((n) => n !== BROWSER)].filter((n) => !has.includes(n));
  return (
    <Dialog title="Which app?" close={() => close()} buttons={<Button type="button" onClick={() => close()}>Cancel</Button>}>
      <div className="s-card s-pick">
        {left.map((n) => (
          <LinkRow key={n} icon={<AppTile name={n} />} label={n} onClick={() => close(n)} />
        ))}
        {!apps && <Row label={<span className="s-none">Looking…</span>} />}
        {apps && !left.length && <Row label={<span className="s-none">All of them have a limit already</span>} />}
      </div>
      <p className="s-detail">
        Not here? Add it in{" "}
        <button type="button" className="s-inline" onClick={() => (close(), connections())}>
          Connections
        </button>{" "}
        first.
      </p>
    </Dialog>
  );
}

function AddRule({ close }: { close: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError(null);
    void api.percy
      .addOrder(text)
      .then((r) => (r.ok ? close() : setError(r.err ?? "That couldn’t be saved.")), (e) => setError(errorText(e)))
      .finally(() => setBusy(false));
  };
  return (
    <Dialog
      title="Add a rule"
      busy={busy}
      close={close}
      onSubmit={save}
      buttons={
        <>
          <Button type="button" onClick={close}>Cancel</Button>
          <Button type="submit" kind="primary" disabled={busy || !text.trim()}>Add rule</Button>
        </>
      }
    >
      <Field label="What he should always do, or never" value={text} placeholder="Never touch the live site on a Friday" onChange={(v) => (setText(v.slice(0, ORDER_MAX)), setError(null))} />
      {error && <p className="s-detail" role="alert">{error}</p>}
    </Dialog>
  );
}

// ------------------------------------------------------------------ Messages and calls

function Messages({ s }: { s: PercyState }) {
  const nav = useNav();
  const p = s.settings;
  const calls = !!s.calls?.key;
  return (
    <Sub title="Messages and calls">
      <Group title="Messages" note="His messages arrive on your phone as notifications, unless you’ve read them on a PC. Turn those off on the phone itself.">
        <Row label="Most messages a day" detail="The ones he starts himself. He picks the moment, not a clock.">
          <Picker label="Most messages a day" value={p.most} options={[...new Set([...MOSTS, p.most])].sort((a, b) => a - b).map((n) => ({ value: n, label: String(n) }))} onChange={(most) => void api.percy.set({ most })} />
        </Row>
      </Group>
      <Group
        title="Calls"
        note={
          <>
            Telegram and the key for calls are in{" "}
            <button type="button" className="s-inline" onClick={() => nav.go("connections")}>
              Connections
            </button>
            .
          </>
        }
      >
        <Row off={!calls} label="Percy may call you" detail={calls ? "When he thinks it can’t wait for a message. Your phone rings." : "Needs the key for calls first."}>
          <Toggle label="Percy may call you" disabled={!calls} checked={calls && p.calls !== false} onChange={(on) => void api.percy.set({ calls: on })} />
        </Row>
        {calls && p.calls !== false && (
          <Row label="Show why he’s calling" detail="On your phone while it rings, also on the lock screen.">
            <Toggle label="Show why he’s calling" checked={p.callWhy !== false} onChange={(callWhy) => void api.percy.set({ callWhy })} />
          </Row>
        )}
        {calls && (
          <Row label="Voice">
            <Picker label="His voice" value={p.voice ?? VOICES[0]} options={VOICE_OPTIONS} onChange={(voice) => void api.percy.set({ voice })} />
          </Row>
        )}
      </Group>
    </Sub>
  );
}

// ------------------------------------------------------------------ On the taskbar

function usePet() {
  const [info, setInfo] = useState<PetInfo | null>(null);
  useEffect(() => {
    void api.pet.get().then(setInfo, () => {});
    return api.on("pet-changed", setInfo);
  }, []);
  return info && { info, set: (patch: Parameters<typeof api.pet.set>[0]) => void api.pet.set(patch).then((i) => i && setInfo(i)) };
}

const SHOWS: { key: ShowKey; label: string; detail?: string }[] = [
  { key: "needs", label: "When something needs you", detail: "An approval or a question." },
  { key: "errors", label: "Errors and sign-ins" },
  { key: "limits", label: "Usage limits", detail: "A chat that moved to another model, or waits for a reset." },
  { key: "finished", label: "Finished replies" },
  { key: "work", label: "Work in progress", detail: "What each agent is doing: writing, reading, running commands, browsing." },
  { key: "usage", label: "High usage", detail: "He tires once a plan is over 80% used." },
  { key: "percy", label: "Percy’s own messages", detail: "A letter when he has written to you." },
  { key: "other", label: "Sync, offline and updates" },
];

function Taskbar({ info, set }: { info: PetInfo; set: (patch: Parameters<typeof api.pet.set>[0]) => void }) {
  const { settings: s, hidden, screens } = info;
  // On, and nothing to see: say why.
  const why = {
    snoozed: `Snoozed until ${s.snoozeUntil ? time24(new Date(s.snoozeUntil).toISOString()) : "later"}.`,
    fullscreen: "Hidden now, because an app fills the screen.",
    crashed: "He ran into a problem, and is back the next time Pigeon starts.",
  };
  const other = screens.filter((x) => !x.main || x.id === s.screen);
  return (
    <Sub title="On the taskbar">
      <Group>
        <Row label="Show Percy" detail={(s.on && hidden && why[hidden]) || "Shows what your agents are doing. Hides in full screen, and makes no sound in Do Not Disturb."}>
          {s.on && hidden === "snoozed" && <Button onClick={() => set({ snoozeUntil: null })}>Wake him</Button>}
          <Toggle label="Show Percy" checked={s.on} onChange={(on) => set({ on, snoozeUntil: null })} />
        </Row>
        <Row label="Size">
          <Picker label="Size" value={s.size} onChange={(size) => set({ size })} options={[{ value: "small", label: "Small" }, { value: "medium", label: "Medium" }, { value: "large", label: "Large" }]} />
        </Row>
        <Row label="Screen">
          <Picker
            label="Screen"
            value={String(s.screen ?? "main")}
            onChange={(v) => set({ screen: v === "main" ? null : Number(v) })}
            options={[
              { value: "main", label: "Main screen" },
              ...other.map((x) => ({ value: String(x.id), label: x.label })),
              ...(s.screen !== null && !other.some((x) => x.id === s.screen) ? [{ value: String(s.screen), label: "A screen that isn’t connected" }] : []),
            ]}
          />
        </Row>
      </Group>
      <Group title="What he shows">
        {SHOWS.map((x) => (
          <Row key={x.key} label={x.label} detail={x.detail}>
            <Toggle label={x.label} checked={s.show[x.key]} onChange={(v) => set({ show: { [x.key]: v } })} />
          </Row>
        ))}
      </Group>
      <Group title="Privacy and sound">
        <Row label="Name the chat" detail="Hovering says which chat it is.">
          <Toggle label="Name the chat" checked={s.names} onChange={(names) => set({ names })} />
        </Row>
        <Row label="Show him in screen shares" detail="Off, other people and recordings don’t see him.">
          <Toggle label="Show him in screen shares" checked={s.shares} onChange={(shares) => set({ shares })} />
        </Row>
        <Row label="Sounds" detail="A soft coo when something needs you or finishes.">
          <Toggle label="Sounds" checked={s.sounds} onChange={(sounds) => set({ sounds })} />
        </Row>
      </Group>
    </Sub>
  );
}
