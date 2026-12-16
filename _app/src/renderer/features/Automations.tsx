// Automations (Figma: "Codex (for review)" A1 list and detail, A2 new automation): prompts
// that run on a schedule on one PC, each run a chat of its own, on any model.

import { useEffect, useMemo, useState } from "react";
import type { Automation, AutomationRun, ModelChoice } from "../../shared/types";
import type { AutomationInput } from "../../shared/api";
import { describeSchedule, describeWhen, HOUR_STEPS, type Schedule } from "../../shared/schedule";
import { Icon } from "../components/Icon";
import { Button, GlassCircle, IconButton, Segmented, Toggle, ToolbarButton } from "../components/controls";
import { api } from "../lib/api";
import { modelLabel, plural, SEP, time24 } from "../lib/format";
import { keyLabel } from "../lib/keys";
import { matchingModel } from "../lib/models";
import { useStore } from "../lib/store";

type Data = Awaited<ReturnType<typeof api.automations.list>>;
type Filter = "all" | "review" | "paused";

/** Everything the two panes show, kept fresh as runs come and go. */
function useAutomations(): Data | null {
  const [data, setData] = useState<Data | null>(null);
  useEffect(() => {
    const load = () => void api.automations.list().then(setData);
    load();
    const off = api.on("automations-changed", load);
    // "next run tomorrow at 08:00" moves on by itself.
    const t = setInterval(load, 60_000);
    return () => {
      off();
      clearInterval(t);
    };
  }, []);
  return data;
}

const toReview = (r: AutomationRun) => !r.reviewed && !!r.conversationId && (r.state === "done" || r.state === "failed");
const running = (r: AutomationRun) => r.state === "running" || r.state === "waiting";
const MODES: { value: Automation["permissionMode"]; label: string }[] = [
  { value: "default", label: "Ask first" },
  { value: "acceptEdits", label: "Accept edits" },
  { value: "auto", label: "Auto" },
  { value: "plan", label: "Plan" },
];
const TELL: { value: Automation["tellMe"]; label: string }[] = [
  { value: "needs", label: "Pause and notify me" },
  { value: "always", label: "Notify me after every run" },
  { value: "never", label: "Don't notify me" },
];

function projectName(a: Pick<Automation, "projectId" | "folder">, projects: { id: string; label: string }[]): string {
  if (a.folder) return a.folder.split(/[\\/]/).filter(Boolean).pop() ?? a.folder;
  return projects.find((p) => p.id === a.projectId)?.label ?? a.projectId?.replace(/^folder:/, "").split("/").pop() ?? "No project";
}

/** "Today, 08:00", "Yesterday, 08:00", "Mon 15 Dec, 08:00". */
function runDay(iso: string): string {
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(new Date()) - day(d)) / 86_400_000);
  const when = diff === 0 ? "Today" : diff === 1 ? "Yesterday" : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  return `${when}, ${time24(iso)}`;
}

const minutes = (ms: number | null) => (ms == null ? null : ms < 60_000 ? "under a minute" : `${Math.round(ms / 60_000)} min`);

/** "Done: fixed 2 failing tests", "Stopped: …", "Skipped: Home PC was off". */
function runLine(r: AutomationRun): string {
  if (r.state === "running") return "Running now";
  if (r.state === "waiting") return "Waiting for your OK";
  if (r.state === "skipped" || r.state === "failed") return r.summary ?? "Stopped";
  return `Done: ${(r.summary ?? "").replace(/^./, (c) => c.toLowerCase())}`.replace(/: $/, "");
}

/** Opens a run's chat (and counts it as reviewed). */
function openRun(r: AutomationRun) {
  if (!r.conversationId) return;
  void api.automations.reviewed(r.id);
  const s = useStore.getState();
  s.setAutomations(false);
  void s.select(r.conversationId);
}

// ------------------------------------------------------------------ the list

export function AutomationList({ showSidebarToggle, onOpen }: { showSidebarToggle: boolean; onOpen: () => void }) {
  const data = useAutomations();
  const selected = useStore((s) => s.automationId);
  const select = useStore((s) => s.selectAutomation);
  const projects = useStore((s) => s.sidebar?.projects ?? []);
  const [filter, setFilter] = useState<Filter>("all");
  const [creating, setCreating] = useState(false);
  const list = data?.automations ?? [];
  const runs = data?.runs ?? [];
  const review = runs.filter(toReview).reverse();
  const paused = list.filter((a) => a.paused);
  const shown = filter === "paused" ? paused : filter === "review" ? [] : list;
  // The first one opens by itself.
  useEffect(() => {
    if (data && (!selected || !list.some((a) => a.id === selected))) select(list[0]?.id ?? null);
  }, [data]);
  return (
    <section className="list-col" aria-label="Automations">
      <div className="list-toolbar drag">
        {showSidebarToggle && <IconButton icon="panel-left" label={`Show sidebar (${keyLabel("Ctrl+B")})`} onClick={() => window.dispatchEvent(new Event("app:toggle-sidebar"))} />}
        <div className="list-title">
          <span className="t1 ellipsis">Automations</span>
          <span className="t2 ellipsis">
            {plural(list.length, "automation")}
            {review.length ? `${SEP}${plural(review.length, "run")} to review` : ""}
          </span>
        </div>
        <GlassCircle icon="plus" label="New automation" onClick={() => setCreating(true)} />
      </div>
      <div className="filters">
        <Segmented
          label="Filter"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "review", label: "To review", count: review.length },
            { value: "paused", label: "Paused", count: paused.length },
          ]}
        />
      </div>
      <div className="rows scroll auto-rows" aria-label="Automations">
        {data && !list.length ? (
          <div className="empty">
            <span className="empty-tile" aria-hidden>
              <Icon name="clock" size={16} />
            </span>
            <div className="title">No automations yet</div>
            <div className="line">A prompt that runs on a schedule, on this {useStore.getState().info?.machine ?? "PC"}, while Conversations is open or in the tray.</div>
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              <Icon name="plus" />
              New automation
            </button>
          </div>
        ) : (
          <>
            {filter !== "paused" && review.length > 0 && <div className="list-header">Runs to review</div>}
            {filter !== "paused" &&
              review.map((r) => {
                const a = list.find((x) => x.id === r.automationId);
                return (
                  <div key={r.id} className="row is-updated" role="button" tabIndex={0} onClick={() => openRun(r)} onKeyDown={(e) => e.key === "Enter" && openRun(r)}>
                    <span className="row-gutter">
                      <span className="unread" aria-label="To review" />
                    </span>
                    <span className="row-main">
                      <span className="row-line1">
                        <span className="row-title ellipsis">{a?.name ?? "Automation"}</span>
                        <span className="row-time">{time24(r.endedAt ?? r.at)}</span>
                      </span>
                      <span className="row-preview ellipsis">{runLine(r)}</span>
                      <span className="row-meta">
                        <span className="row-where">
                          <Icon name="monitor" size={14} />
                          <span>{a?.machine}</span>
                          <span className="dot">·</span>
                          <span className="ellipsis">{a ? projectName(a, projects) : ""}</span>
                        </span>
                      </span>
                    </span>
                  </div>
                );
              })}
            {shown.length > 0 && <div className="list-header">Automations</div>}
            {shown.map((a) => {
              const live = runs.some((r) => r.automationId === a.id && running(r));
              const next = data?.next[a.id];
              const bits = [a.paused ? "Paused" : null, describeSchedule(a.schedule), modelLabel(a.model), live ? "running now" : null].filter(Boolean);
              return (
                <div
                  key={a.id}
                  className="row"
                  role="button"
                  aria-pressed={selected === a.id}
                  aria-current={selected === a.id || undefined}
                  tabIndex={0}
                  onClick={() => {
                    select(a.id);
                    onOpen();
                  }}
                  onKeyDown={(e) => e.key === "Enter" && (select(a.id), onOpen())}
                >
                  <span className="row-gutter" />
                  <span className="row-main">
                    <span className="row-line1">
                      <span className="row-title ellipsis">{a.name}</span>
                      <span className="row-time">{live ? "Now" : next ? time24(next) : ""}</span>
                    </span>
                    <span className="row-preview ellipsis">{bits.join(SEP)}</span>
                    <span className="row-meta">
                      <span className="row-where">
                        <Icon name="monitor" size={14} />
                        <span>{a.machine}</span>
                        <span className="dot">·</span>
                        <span className="ellipsis">{projectName(a, projects)}</span>
                      </span>
                      {live && <span className="live">Live</span>}
                    </span>
                  </span>
                </div>
              );
            })}
          </>
        )}
      </div>
      {creating && (
        <AutomationSheet
          onClose={(made) => {
            setCreating(false);
            if (made) select(made);
          }}
        />
      )}
    </section>
  );
}

// ------------------------------------------------------------------ the detail

export function AutomationDetail({ onBack }: { narrow: boolean; onBack?: () => void }) {
  const data = useAutomations();
  const id = useStore((s) => s.automationId);
  const projects = useStore((s) => s.sidebar?.projects ?? []);
  const toast = useStore((s) => s.toast);
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const models = useModelList();
  useEffect(() => {
    setMenu(false);
    setConfirmDelete(false);
  }, [id]);
  const a = data?.automations.find((x) => x.id === id) ?? null;
  if (!a)
    return (
      <section className="detail" aria-label="Automation">
        <div className="detail-toolbar drag" />
        <div className="empty">
          <div className="title">No automation selected</div>
          <div className="line">Pick one from the list, or make a new one with +.</div>
        </div>
      </section>
    );
  const runs = (data?.runs ?? []).filter((r) => r.automationId === a.id).reverse();
  const next = data?.next[a.id];
  const here = a.machine === data?.machine;
  const other = matchingModel(a.model, models);
  const runNow = async () => {
    const r = await api.automations.run(a.id);
    toast({ text: r.ok ? `${a.name} is running` : (r.err ?? "Couldn't start it"), icon: r.ok ? "check" : "alert" });
  };
  const subtitle = [describeSchedule(a.schedule), a.paused ? "paused" : next ? `next run ${describeWhen(new Date(next))}` : null, a.machine].filter(Boolean).join(SEP);
  const rows: [string, string][] = [
    ["Schedule", describeSchedule(a.schedule)],
    ["Model", modelLabel(a.model) ?? a.model],
    ["If its limit is reached", a.switchOnLimit ? (other ? `Switch to ${other.label}` : "Switch to the matching model") : "Stop"],
    ["Project", `${projectName(a, projects)}${SEP}${a.machine}`],
    ["Works in", a.ownCopy ? "Its own copy" : "This folder"],
    ["Permissions", MODES.find((m) => m.value === a.permissionMode)?.label ?? a.permissionMode],
    ["Tell me", a.tellMe === "needs" ? "Only if it needs me" : a.tellMe === "always" ? "After every run" : "Never"],
  ];
  return (
    <section className="detail auto-detail" aria-label={a.name}>
      <div className={`detail-toolbar drag${onBack ? " with-back" : ""}`}>
        {onBack && <IconButton icon="arrow-left" label={`Back (${keyLabel("Alt+Left")})`} onClick={onBack} />}
        <div className="detail-title">
          <span className="t1 ellipsis">
            <span className="title-text">{a.name}</span>
          </span>
          <span className="t2 ellipsis">{subtitle}</span>
        </div>
        <ToolbarButton icon="zap" onClick={() => void runNow()} disabled={!here} title={here ? "Run it now" : `It runs on ${a.machine}`}>
          Run now
        </ToolbarButton>
        <GlassCircle icon="ellipsis" label="More" onClick={() => setMenu(!menu)} />
        {menu && (
          <div className="menu auto-menu" role="menu">
            <button type="button" className="menu-item" role="menuitem" onClick={() => (setMenu(false), setEditing(true))}>
              <Icon name="pencil" />
              <span className="text">Edit</span>
            </button>
            <button type="button" className="menu-item" role="menuitem" onClick={() => (setMenu(false), void api.automations.update(a.id, { paused: !a.paused }))}>
              <Icon name={a.paused ? "play" : "pause"} />
              <span className="text">{a.paused ? "Resume" : "Pause"}</span>
            </button>
            <button type="button" className="menu-item danger" role="menuitem" onClick={() => (setMenu(false), setConfirmDelete(true))}>
              <Icon name="trash-2" />
              <span className="text">Delete…</span>
            </button>
          </div>
        )}
      </div>
      <div className="auto-body scroll">
        {confirmDelete && (
          <div className="copy-clash" role="alert">
            <Icon name="triangle-alert" />
            <div className="text">
              <span className="title">{`Delete ${a.name}?`}</span>
              <span className="sub">It stops running, and its list of runs goes. The chats it ran stay in your conversations.</span>
            </div>
            <Button kind="plain" autoFocus onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button kind="danger" onClick={() => void api.automations.remove(a.id)}>
              Delete
            </Button>
          </div>
        )}
        <div className="auto-label">Instructions</div>
        <div className="auto-prompt selectable">{a.prompt}</div>
        <div className="auto-label">Settings</div>
        <div className="auto-card">
          {rows.map(([k, v]) => (
            <button key={k} type="button" className="auto-row" onClick={() => setEditing(true)}>
              <span className="k">{k}</span>
              <span className="v">{v}</span>
              <Icon name="chevron-right" size={12} />
            </button>
          ))}
        </div>
        <div className="auto-label">Recent runs</div>
        {runs.length ? (
          <div className="auto-card">
            {runs.slice(0, 30).map((r) => {
              const tone = toReview(r) ? "review" : r.state === "done" ? "ok" : r.state === "failed" ? "bad" : running(r) ? "live" : "off";
              const sub = [runLine(r), r.switchedTo ? `finished on ${modelLabel(r.switchedTo)}` : null, r.files ? `${plural(r.files, "file")} changed` : null, minutes(r.durationMs)].filter(Boolean).join(SEP);
              return (
                <div key={r.id} className="auto-run">
                  <span className={`run-dot ${tone}`} aria-hidden />
                  <div className="text">
                    <span className="title">{runDay(r.at)}</span>
                    <span className="sub">{sub}</span>
                  </div>
                  {r.conversationId && (toReview(r) ? (
                    <Button kind="primary" onClick={() => openRun(r)}>
                      Review
                    </Button>
                  ) : (
                    <Button kind="plain" onClick={() => openRun(r)}>
                      Open
                    </Button>
                  ))}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="auto-none">{a.paused ? "Paused: it won't run until you resume it." : here ? `No runs yet. The first one is ${next ? describeWhen(new Date(next)) : "soon"}.` : `It runs on ${a.machine}.`}</div>
        )}
      </div>
      {editing && <AutomationSheet initial={a} onClose={() => setEditing(false)} />}
    </section>
  );
}

// ------------------------------------------------------------------ new / edit

function useModelList(): ModelChoice[] {
  const [models, setModels] = useState<ModelChoice[]>([]);
  useEffect(() => void api.chat.models().then(setModels, () => setModels([])), []);
  return models;
}

const KINDS: { value: Schedule["kind"]; label: string }[] = [
  { value: "weekdays", label: "Mon to Fri" },
  { value: "daily", label: "Every day" },
  { value: "weekly", label: "One day a week" },
  { value: "monthly", label: "One date a month" },
  { value: "hours", label: "Every few hours" },
];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function withKind(s: Schedule, kind: Schedule["kind"]): Schedule {
  const time = "time" in s ? s.time : "08:00";
  if (kind === "hours") return { kind, every: 2 };
  if (kind === "weekly") return { kind, day: 1, time };
  if (kind === "monthly") return { kind, date: 1, time };
  return { kind, time };
}

export function AutomationSheet({ initial, onClose }: { initial?: Automation; onClose: (madeId?: string) => void }) {
  const projects = useStore((s) => s.sidebar?.projects ?? []);
  const machine = useStore((s) => s.info?.machine ?? "this PC");
  const defaultMode = useStore((s) => s.settings?.defaultPermissionMode ?? "default");
  const models = useModelList();
  const [f, setF] = useState<AutomationInput>(
    () =>
      initial ?? {
        name: "",
        prompt: "",
        schedule: { kind: "weekdays", time: "08:00" },
        model: "opus",
        projectId: projects.find((p) => !p.id.startsWith("folder:_"))?.id ?? null,
        folder: null,
        ownCopy: false,
        switchOnLimit: true,
        permissionMode: defaultMode,
        tellMe: "needs",
        paused: false,
      },
  );
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copyOk, setCopyOk] = useState<{ ok: boolean; err?: string } | null>(null);
  const set = (patch: Partial<AutomationInput>) => setF((x) => ({ ...x, ...patch }));
  useEffect(() => {
    let live = true;
    void api.copy.can(f.projectId, f.folder).then((r) => live && setCopyOk(r));
    return () => {
      live = false;
    };
  }, [f.projectId, f.folder]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  const other = useMemo(() => matchingModel(f.model, models), [f.model, models]);
  const save = async (thenRun: boolean) => {
    setErr(null);
    setBusy(true);
    const input = { ...f, ownCopy: f.ownCopy && !!copyOk?.ok };
    const r = initial ? await api.automations.update(initial.id, input) : await api.automations.create(input);
    if (r.ok && thenRun && r.automation) {
      const run = await api.automations.run(r.automation.id);
      if (!run.ok) {
        setBusy(false);
        return setErr(run.err ?? "It was saved, but the test run didn't start.");
      }
      useStore.getState().toast({ text: `${r.automation.name} is running`, icon: "check" });
    }
    setBusy(false);
    if (!r.ok) return setErr(r.err ?? "Couldn't save it");
    onClose(r.automation?.id);
  };
  const s = f.schedule;
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet auto-sheet" role="dialog" aria-modal="true" aria-labelledby="auto-sheet-title">
        <div id="auto-sheet-title" className="auto-sheet-title">
          {initial ? "Edit automation" : "New automation"}
        </div>
        <label className="auto-field">
          <span>Name</span>
          <input type="text" value={f.name} maxLength={80} autoFocus={!initial} placeholder="Morning build check" onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="auto-field">
          <span>What should it do?</span>
          <textarea rows={4} value={f.prompt} placeholder="Pull the latest main, install, and run the tests and the type check. If anything fails, fix it in your own copy and stop there." onChange={(e) => set({ prompt: e.target.value })} />
        </label>
        <div className="auto-card">
          <div className="auto-row static">
            <span className="k">When</span>
            <span className="v auto-when">
              <select aria-label="How often" value={s.kind} onChange={(e) => set({ schedule: withKind(s, e.target.value as Schedule["kind"]) })}>
                {KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
              {s.kind === "weekly" && (
                <select aria-label="Day" value={s.day} onChange={(e) => set({ schedule: { ...s, day: Number(e.target.value) } })}>
                  {DAY_NAMES.map((d, i) => (
                    <option key={d} value={i}>
                      {d}
                    </option>
                  ))}
                </select>
              )}
              {s.kind === "monthly" && (
                <select aria-label="Date" value={s.date} onChange={(e) => set({ schedule: { ...s, date: Number(e.target.value) } })}>
                  {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              )}
              {s.kind === "hours" ? (
                <select aria-label="Every" value={s.every} onChange={(e) => set({ schedule: { kind: "hours", every: Number(e.target.value) } })}>
                  {HOUR_STEPS.map((h) => (
                    <option key={h} value={h}>
                      {h === 1 ? "every hour" : `every ${h} hours`}
                    </option>
                  ))}
                </select>
              ) : (
                <input type="time" aria-label="Time" value={s.time} onChange={(e) => e.target.value && set({ schedule: { ...s, time: e.target.value } })} />
              )}
            </span>
          </div>
          <div className="auto-row static">
            <span className="k">Model</span>
            <span className="v">
              <select aria-label="Model" value={f.model} onChange={(e) => set({ model: e.target.value })}>
                {!models.some((m) => m.value === f.model) && <option value={f.model}>{modelLabel(f.model) ?? f.model}</option>}
                {models.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </span>
          </div>
          <div className="auto-row static">
            <span className="k">Project</span>
            <span className="v">
              <select
                aria-label="Project"
                value={f.folder ? "folder" : (f.projectId ?? "")}
                onChange={(e) => {
                  const v = e.target.value;
                  // Another folder: picked in Windows' own dialog.
                  if (v === "pick") void api.app.pickFolder().then((folder) => folder && set({ folder, projectId: null }));
                  else if (v !== "folder") set({ projectId: v || null, folder: null });
                }}
              >
                {!f.projectId && !f.folder && <option value="">Pick a project</option>}
                {f.folder && <option value="folder">{f.folder.split(/[\\/]/).filter(Boolean).pop()}</option>}
                {projects
                  .filter((p) => p.id !== "folder:*")
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                <option value="pick">Choose a folder…</option>
              </select>
            </span>
          </div>
          <div className="auto-row static">
            <span className="k">Runs on</span>
            <span className="v">{initial?.machine ?? machine}</span>
          </div>
          <div className="auto-row static">
            <span className="k">
              Permissions
            </span>
            <span className="v">
              <select aria-label="Permissions" value={f.permissionMode} onChange={(e) => set({ permissionMode: e.target.value as Automation["permissionMode"] })}>
                {MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </span>
          </div>
          <div className="auto-row static two">
            <span className="k">
              Work in its own copy
              <span className="d">{copyOk && !copyOk.ok ? (copyOk.err ?? "Not available for this project.") : "Changes wait on a separate branch until you merge them."}</span>
            </span>
            <Toggle label="Work in its own copy" checked={f.ownCopy && !!copyOk?.ok} disabled={!copyOk?.ok} onChange={(v) => set({ ownCopy: v })} />
          </div>
          <div className="auto-row static two">
            <span className="k">
              If its limit is reached, switch models
              <span className="d">{other ? `${modelLabel(f.model) ?? f.model} moves to ${other.label} so the run still finishes.` : "It moves to the other company's matching model so the run still finishes."}</span>
            </span>
            <Toggle label="If its limit is reached, switch models" checked={f.switchOnLimit} onChange={(v) => set({ switchOnLimit: v })} />
          </div>
          <div className="auto-row static two">
            <span className="k">
              When it needs your OK
              <span className="d">Nobody may be watching, so it doesn't guess.</span>
            </span>
            <span className="v">
              <select aria-label="When it needs your OK" value={f.tellMe} onChange={(e) => set({ tellMe: e.target.value as Automation["tellMe"] })}>
                {TELL.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </span>
          </div>
        </div>
        <p className="auto-foot">{`Runs while Conversations is open or in the tray on ${initial?.machine ?? machine}. If the PC is off, the run is skipped and noted.`}</p>
        {err && (
          <p className="auto-err" role="alert">
            {err}
          </p>
        )}
        <div className="auto-actions">
          <Button kind="plain" disabled={busy} onClick={() => void save(true)}>
            Test run now
          </Button>
          <span className="spacer" />
          <Button kind="secondary" onClick={() => onClose()}>
            Cancel
          </Button>
          <Button kind="primary" disabled={busy} onClick={() => void save(false)}>
            {initial ? "Save" : "Create"}
          </Button>
        </div>
      </div>
    </div>
  );
}
