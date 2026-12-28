// Automations on the phone: what runs by itself, one of them, and the sheet of one running now.
// New ones are made on a PC; here you look, run one now, pause it, or change when and how it runs.
import { useState } from "react";
import type { Automation, AutomationRun } from "../../shared/types";
import { describeSchedule, describeWhen, HOUR_STEPS, type Schedule } from "../../shared/schedule";
import { minutes, MODES, modelMenu, projectName, runDay, runLine, running, useModelList } from "../../renderer/features/Automations";
import { api } from "../../renderer/lib/api";
import { modelLabel, plural } from "../../renderer/lib/format";
import { useStore } from "../../renderer/lib/store";
import { useWorkspaceName, usePhone } from "../state";
import { AskSheet, Big, Cell, Group, PageOf, PickCell, Sheet, Switch, Working } from "./kit";
import { useLive, type Autos } from "./live";
import { CallBar } from "./Call";
import { useNav } from "./nav";
import { openChat } from "./open";

const fail = (text: string) => useStore.getState().toast({ text, icon: "alert" });
const OLD = "Pigeon on your PC needs updating for that";
const say = (e: unknown, what: string) => fail(/can't be used/.test((e as Error)?.message ?? "") ? OLD : what);
async function change(a: Automation, patch: Partial<Automation>) {
  const before = useLive.getState().autos;
  // Shown at once; put back if it didn't work.
  if (before) useLive.setState({ autos: { ...before, automations: before.automations.map((x) => (x.id === a.id ? { ...x, ...patch } : x)) } });
  try {
    await api.automations.update(a.id, patch);
  } catch (e) {
    useLive.setState({ autos: before });
    say(e, "Couldn’t change it");
  }
}
async function runNow(a: Automation) {
  try {
    const r = await api.automations.run(a.id);
    useStore.getState().toast({ text: r.ok ? `${a.name} is running` : (r.err ?? "Couldn’t start it"), icon: r.ok ? "check" : "alert" });
  } catch (e) {
    say(e, "Couldn’t start it");
  }
}
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
const next = (d: Autos, a: Automation) => (d.next[a.id] ? cap(describeWhen(new Date(d.next[a.id]!))) : describeSchedule(a.schedule));
const runsOf = (d: Autos, id: string) => d.runs.filter((r) => r.automationId === id).reverse();

export function AutomationsPage() {
  const d = useLive((s) => s.autos);
  const push = useNav((s) => s.push);
  const { session } = usePhone();
  const ws = useWorkspaceName(session?.ws.room) ?? session?.ws.name;
  const list = d?.automations ?? [];
  const now = list.filter((a) => d!.runs.some((r) => r.automationId === a.id && running(r)));
  const paused = list.filter((a) => a.paused && !now.includes(a));
  const coming = list.filter((a) => !a.paused && !now.includes(a)).sort((a, b) => String(d!.next[a.id] ?? "~").localeCompare(String(d!.next[b.id] ?? "~")));
  const pcs = new Set(list.map((a) => a.machine)).size;
  const open = (a: Automation) => () => push({ k: "automation", id: a.id });
  return (
    <PageOf title="Automations" sub={d ? `${list.length} in ${ws ?? "this workspace"}` : undefined}>
      {now.length > 0 && (
        <Group label="Running">
          {now.map((a) => {
            const r = runsOf(d!, a.id).find(running)!;
            return <Cell key={a.id} lead={<span className="lead"><Working /></span>} title={a.name} sub={r.state === "waiting" ? "Waiting for your OK" : `On ${a.machine}`} value={since(r)} end="go" onClick={open(a)} />;
          })}
        </Group>
      )}
      {coming.length > 0 && (
        <Group label="Coming up">
          {coming.map((a) => (
            <Cell key={a.id} title={a.name} sub={[describeSchedule(a.schedule), pcs > 1 ? a.machine : null].filter(Boolean).join(" · ")} value={d!.next[a.id] ? next(d!, a) : undefined} end="go" onClick={open(a)} />
          ))}
        </Group>
      )}
      {paused.length > 0 && (
        <Group label="Paused">
          {paused.map((a) => (
            <Cell key={a.id} title={a.name} sub={[describeSchedule(a.schedule), pcs > 1 ? a.machine : null].filter(Boolean).join(" · ")} end="go" onClick={open(a)} />
          ))}
        </Group>
      )}
      {!d && <p className="ph-none">Your automations show when a PC is on.</p>}
      {d && !list.length && <p className="ph-none">No automations yet. You make them in Pigeon on a PC.</p>}
      {!!list.length && <p className="ph-note">You make new ones in Pigeon on a PC.</p>}
    </PageOf>
  );
}
const since = (r: AutomationRun) => {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(r.at)) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** When it runs, a tap each: how often, then its day and time. */
function WhenSheet({ s, onPick, onClose }: { s: Schedule; onPick: (s: Schedule) => void; onClose: () => void }) {
  const [now, set] = useState<Schedule>(s);
  const time = "time" in now ? now.time : "08:00";
  const to = (kind: Schedule["kind"]): Schedule => (kind === "hours" ? { kind, every: 2 } : kind === "weekly" ? { kind, day: 1, time } : kind === "monthly" ? { kind, date: 1, time } : { kind, time });
  const KINDS: [Schedule["kind"], string][] = [["weekdays", "Mon to Fri"], ["daily", "Every day"], ["weekly", "One day a week"], ["monthly", "One date a month"], ["hours", "Every few hours"]];
  const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  return (
    <Sheet title="When" sub={describeSchedule(now)} onClose={onClose} foot={<><Big onClick={onClose}>Cancel</Big><Big kind="accent" onClick={() => (onPick(now), onClose())}>Done</Big></>}>
      <Group>
        {KINDS.map(([k, label]) => (
          <Cell key={k} title={label} end={now.kind === k ? "check" : null} onClick={() => now.kind !== k && set(to(k))} />
        ))}
      </Group>
      <Group>
        {now.kind === "weekly" && <PickCell title="Day" value={now.day} options={DAYS.map((label, value) => ({ value, label }))} onPick={(day) => set({ ...now, day })} />}
        {now.kind === "monthly" && <PickCell title="Date" value={now.date} options={Array.from({ length: 28 }, (_, i) => ({ value: i + 1, label: String(i + 1) }))} onPick={(date) => set({ ...now, date })} />}
        {now.kind === "hours" ? (
          <PickCell title="Every" value={now.every} options={HOUR_STEPS.map((value) => ({ value, label: plural(value, "hour") }))} onPick={(every) => set({ ...now, every })} />
        ) : (
          <label className="ph-cell">
            <span className="text">
              <span className="t">Time</span>
            </span>
            <input type="time" value={time} onChange={(e) => e.target.value && set({ ...now, time: e.target.value })} />
          </label>
        )}
      </Group>
    </Sheet>
  );
}

export function AutomationPage({ id }: { id: string }) {
  const d = useLive((s) => s.autos);
  const projects = useStore((s) => s.sidebar?.projects ?? []);
  const models = useModelList();
  const [when, setWhen] = useState(false);
  const [auto, setAuto] = useState(false);
  const a = d?.automations.find((x) => x.id === id);
  if (!d || !a)
    return (
      <PageOf title="Automation">
        <p className="ph-none">{d ? "It isn’t there any more." : "Your automations show when a PC is on."}</p>
      </PageOf>
    );
  const runs = runsOf(d, a.id);
  const live = runs.find(running);
  const menu = modelMenu(models, a.model);
  const here = a.machine === d.machine;
  return (
    <PageOf
      title={a.name}
      sub={`On ${a.machine}${live ? " · running now" : a.paused ? " · paused" : d.next[a.id] ? ` · next run ${describeWhen(new Date(d.next[a.id]!))}` : ""}`}
      foot={
        live?.conversationId ? (
          <Big onClick={() => openChat(live.conversationId!)}>Open the chat</Big>
        ) : (
          <Big disabled={!here || !!live} onClick={() => void runNow(a)}>
            {here ? "Run now" : `Runs on ${a.machine}`}
          </Big>
        )
      }
    >
      {!a.away && (
        <Group>
          <Cell title="On" trailing={<Switch label="On" on={!a.paused} onChange={(on) => void change(a, { paused: !on })} />} />
        </Group>
      )}
      <Group label="Instructions">
        <div className="ph-prose selectable">{a.prompt}</div>
      </Group>
      <Group label="How it runs" note={a.away ? `You change it on ${a.machine}.` : undefined}>
        <Cell title="When" value={describeSchedule(a.schedule)} {...(a.away ? {} : { end: "pick" as const, onClick: () => setWhen(true) })} />
        {a.away && <Cell title="Model" value={modelLabel(a.model) ?? a.model} />}
        {a.away && <Cell title="Permissions" value={MODES.find((m) => m.value === a.permissionMode)?.label ?? a.permissionMode} />}
        {!a.away && <PickCell title="Model" value={menu.value} display={modelLabel(a.model) ?? undefined} options={menu.options.map((o) => ({ value: o.value, label: o.label }))} onPick={(model) => void change(a, { model })} />}
        {!a.away && <PickCell title="Permissions" value={a.permissionMode} options={MODES} onPick={(m) => (m === "auto" ? setAuto(true) : void change(a, { permissionMode: m }))} />}
        <Cell title="Project" value={projectName(a, projects)} />
      </Group>
      {runs.length > 0 && (
        <Group label="Earlier runs">
          {runs.slice(0, 20).map((r) => (
            <Cell
              key={r.id}
              lead={<span className="lead">{running(r) ? <Working /> : <span className={`ph-mark ${r.state === "done" ? "good" : r.state === "failed" ? "bad" : ""}`} />}</span>}
              title={runDay(r.at)}
              sub={[runLine(r), minutes(r.durationMs)].filter(Boolean).join(" · ")}
              end={r.conversationId ? "go" : null}
              onClick={r.conversationId ? () => (void api.automations.reviewed(r.id).catch(() => {}), openChat(r.conversationId!)) : undefined}
            />
          ))}
        </Group>
      )}
      {when && <WhenSheet s={a.schedule} onPick={(schedule) => void change(a, { schedule })} onClose={() => setWhen(false)} />}
      {auto && <AskSheet title="Run it on Auto?" why="It runs while you’re away, so nobody sees what it does as it does it. On Auto it runs tools, edits files and browses without asking." yes="Use Auto" onYes={() => void change(a, { permissionMode: "auto" })} onClose={() => setAuto(false)} />}
    </PageOf>
  );
}

/** The run a chat is, when an automation started it and it's still going. */
export function useRunOf(chat: string | null): { a: Automation; run: AutomationRun } | null {
  const d = useLive((s) => s.autos);
  const run = chat ? d?.runs.find((r) => r.conversationId === chat && running(r)) : undefined;
  const a = run && d!.automations.find((x) => x.id === run.automationId);
  return a ? { a, run: run! } : null;
}

export function RunSheet({ chat, onClose }: { chat: string; onClose: () => void }) {
  const d = useLive((s) => s.autos);
  const it = useRunOf(chat);
  const push = useNav((s) => s.push);
  if (!it || !d) return null;
  const { a, run } = it;
  const before = runsOf(d, a.id).length - 1;
  return (
    <Sheet
      title={a.name}
      sub={<span className="live">{run.state === "waiting" ? "Waiting for your OK" : `Running now · ${since(run)}`}</span>}
      onClose={onClose}
      foot={
        <>
          <Big onClick={() => (void change(a, { paused: !a.paused }), onClose())}>{a.paused ? "Resume" : "Pause"}</Big>
          <Big kind="danger" onClick={() => (void api.chat.stop(chat), onClose())}>
            Stop this run
          </Big>
        </>
      }
    >
      <Group>
        <Cell title="Runs" value={describeSchedule(a.schedule)} />
        <Cell title="Next run" value={a.paused ? "Paused" : next(d, a)} />
        <Cell title="Model" value={modelLabel(run.switchedTo ?? a.model) ?? a.model} />
        <Cell title="Earlier runs" value={before > 0 ? String(before) : "None"} end="go" onClick={() => push({ k: "automation", id: a.id })} />
      </Group>
    </Sheet>
  );
}

/** Over the message box: a call that goes on, and that this chat is an automation at work. */
export const RunBar = ({ chat }: { chat: string | null }) => (
  <>
    <CallBar />
    {chat && <Running chat={chat} />}
  </>
);
function Running({ chat }: { chat: string }) {
  const it = useRunOf(chat);
  const state = useLive((s) => s.status[chat]);
  if (!it) return null;
  return (
    <button type="button" className="ph-runbar" onClick={() => useNav.getState().open({ k: "automation", chat })}>
      <Working />
      <span className="text">
        <span className="t">Automation running</span>
        <span className="s ellipsis">{it.run.state === "waiting" ? "Waiting for your OK" : state?.activity || (state?.state === "writing" ? "Writing a reply" : "Working on it")}</span>
      </span>
      <span className="v">{since(it.run)}</span>
    </button>
  );
}
