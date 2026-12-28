// The rest of your setup: what your other PCs have that this one doesn't (Figma S4c), then what was
// here already (S4d), in the welcome's window; and the same later, in Settings.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { RestCompare, RestDone, RestItem, RestView } from "../../shared/setup-rest";
import { AppMark } from "../components/AppMark";
import { Icon } from "../components/Icon";
import { Button, IconButton, Spinner, Toggle } from "../components/controls";
import { api } from "../lib/api";
import { SEP, ago, plural } from "../lib/format";
import { pcWord } from "../lib/platform";
import { alreadyRows, coming, comingRows, iconOf, leftRow, moreRow, nameOf, promise, runs, sources, type RestRow } from "../lib/rest-rows";
import { useFittedWindow } from "./FirstRun";

const NOT_READY: Record<Exclude<RestView["state"], "ready">, string> = {
  none: "Your other PCs haven’t put anything here yet.",
  "no-store": "Your other PCs haven’t put anything here yet.",
  "no-keys": "This PC isn’t let in to your keys yet. Do that first, then this comes too.",
  offline: "There’s no connection right now. You can do this later in Settings.",
  failed: "Your other PCs’ things couldn’t be read. You can try again later in Settings.",
};
/** (The words say PC; on a Mac it's a Mac.) */
const here = (s: string) => s.replace(/\b(this|This) PC\b/g, `$1 ${pcWord()}`);

/** While another PC is still sending, or may be about to: looked at again this often. */
const AGAIN_MS = 8000;

function Row({ row, children }: { row: Pick<RestRow, "icon" | "title" | "detail" | "more">; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="check-row with-action">
      <Icon name={row.icon} size={18} className={row.icon === "triangle-alert" ? "bad" : "strong"} />
      <div className="text">
        <div className="t1">{row.title}</div>
        <div className="t2">
          {here(row.detail)}
          {row.more && (
            <>
              {" "}
              <button type="button" className="text-link" aria-expanded={open} aria-label={`${open ? "Hide details" : "Details"}: ${row.title}`} onClick={() => setOpen(!open)}>{open ? "Hide details" : "Details"}</button>
            </>
          )}
        </div>
        {open && row.more?.map((m) => <div key={m.name} className="t2"><b>{m.name}</b>: {m.text}</div>)}
      </div>
      {children}
    </div>
  );
}

/** The welcome's window around one step. */
function Shell({ step, onClose, dep, children }: { step?: string; onClose: (() => void) | null; dep: unknown; children: ReactNode }) {
  // (In the guide, the window around it is the guide's.)
  return onClose ? <OwnWindow step={step} onClose={onClose} dep={dep}>{children}</OwnWindow> : <div className="setup-rest inside">{children}</div>;
}
function OwnWindow({ step, onClose, dep, children }: { step?: string; onClose: () => void; dep: unknown; children: ReactNode }) {
  const win = useFittedWindow(dep);
  return (
    <div className="welcome-window first-run setup-rest">
      <div className="welcome-drag drag" />
      <div ref={win} className="fitted">
        {step && <div className="setup-step">{step}</div>}
        <IconButton icon="x" label="Close" className="close" onClick={onClose} />
        <div className="welcome-icon">
          <AppMark size={72} />
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * `more`: rows from other parts of the set-up that come at the same time (private files).
 * `already`: rows of what those found here (projects). `onDone`: the step is over; `later`: put off.
 * `waits`: your other PC may only just have let this one in, so with nothing there it's looked at again.
 */
export function SetupRest({ step, more = [], already = [], waits = false, onAct, onDone, onClose }: { step?: string; waits?: boolean; more?: RestRow[]; already?: RestRow[]; onAct?: (row: RestRow) => void; onDone: (r: { later: boolean }) => void; onClose: (() => void) | null }) {
  const [view, setView] = useState<RestView | null>(null);
  const [done, setDone] = useState<RestDone | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [why, setWhy] = useState(false);
  // What you turned on in Choose (null: you haven't chosen, so all of it).
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState<"bring" | "undo" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [comparing, setComparing] = useState<string | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const load = useCallback(() => api.rest.compare().then((v) => (setView(v), v)), []);
  useEffect(() => void load().catch(() => setError("Something went wrong. Try again.")), [load]);
  const screen = done ? "already" : choosing ? "choose" : "coming";
  useEffect(() => title.current?.focus(), [screen, !view]);
  // (Not while you choose: the list stays as you read it.)
  const again = screen === "coming" && !busy && (view ? !!view.more || (waits && !view.items.length && !view.left.length) : waits);
  useEffect(() => {
    if (!again) return;
    const t = setInterval(() => void load().then(() => setError(null), () => {}), AGAIN_MS);
    return () => clearInterval(t);
  }, [again, load]);
  const dep = `${screen}${JSON.stringify(view)}${busy}${error}${why}${more.length}${already.length}`;

  const work = async (what: "bring" | "undo", fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    setError(null);
    try {
      await fn();
    } catch {
      setError("Something went wrong. Try again.");
    }
    setBusy(null);
  };
  const items = view ? coming(view) : [];
  const going = items.filter((i) => !picked || picked.has(i.id));
  const bring = (only?: string[]) =>
    work("bring", async () => {
      const ids = only ?? going.map((i) => i.id);
      const off = items.filter((i) => !going.includes(i)).map((i) => i.id);
      if (!only && off.length) await api.rest.keepOff(off);
      const r = await api.rest.bring(ids);
      if (r.err) return setError(r.err);
      const now = await load();
      if (only) {
        if (r.failed.length) return setError(r.failed[0].why);
        const s = await api.rest.signIn(only);
        return s.ok ? undefined : setError(s.err ?? "You can sign in from a chat: type /mcp.");
      }
      // The rest of it is still on its way: shown here as it comes.
      if (now.more && !alreadyRows(r, now.items).length) {
        setPicked(null);
        return setChoosing(false);
      }
      // Nothing to tell: on with the set-up.
      if (!alreadyRows(r, now.items).length && !already.length) return onDone({ later: false });
      setDone(r);
    });
  const act = (row: RestRow) => {
    if (row.act?.does === "compare") setComparing(row.act.ids[0]);
    else if (row.act?.does === "get" && row.act.url) void api.app.openExternal(row.act.url);
    // (Signing in is to a server that is here: those come first.)
    else if (row.act?.does === "signin") void bring(row.act.ids);
    else onAct?.(row);
  };
  const button = (row: RestRow) =>
    row.act && (
      <Button kind="plain" disabled={!!busy} aria-label={`${row.act.label}: ${row.title}`} onClick={() => act(row)}>
        {row.act.label}
      </Button>
    );
  const problem = error && <p className="ws-error" role="alert">{here(error)}</p>;

  if (!view)
    return (
      <Shell step={step} onClose={onClose} dep={dep}>
        <h1 ref={title} tabIndex={-1}>The rest of your setup</h1>
        {problem || <p className="lede" role="status"><Spinner size={14} /> Looking at what your other PCs have.</p>}
        {error && (
          <div className="row-actions">
            <Button kind="plain" className="btn-lg" onClick={() => onDone({ later: true })}>Not now</Button>
          </div>
        )}
      </Shell>
    );

  if (screen === "already") {
    const rows = [...alreadyRows(done, view.items)];
    // Older copies first, then your projects, then what is different.
    const at = rows.findIndex((r) => r.icon !== "check");
    rows.splice(at < 0 ? rows.length : at, 0, ...already);
    if (view.more) rows.push(moreRow(view.more, "You can bring the rest in Settings."));
    return (
      <Shell step={step} onClose={onClose} dep={dep}>
        <h1 ref={title} tabIndex={-1}>Some of it is already here</h1>
        <p className="lede">{here("Pigeon found older pieces on this PC. Nothing gets lost.")}</p>
        <div className="checklist rows scroll">
          {rows.map((r) => (
            <Row key={r.key} row={r}>{button(r)}</Row>
          ))}
        </div>
        {problem}
        <div className="row-actions">
          <Button kind="primary" className="btn-lg" disabled={!!busy} onClick={() => onDone({ later: false })}>Continue</Button>
          {!!done?.done.length && (
            <Button
              kind="plain"
              disabled={!!busy}
              onClick={() =>
                void work("undo", async () => {
                  const r = await api.rest.undo();
                  if (r.err) return setError(r.err);
                  if (r.left.length) setError(`${r.left.join(", ")} changed since, so ${r.left.length === 1 ? "it was" : "they were"} left as ${r.left.length === 1 ? "it is" : "they are"}.`);
                  await load();
                  setDone(null);
                })
              }
            >
              {busy === "undo" ? "Undoing…" : "Undo"}
            </Button>
          )}
        </div>
        <div className="foot">Not sure? Continue. You can decide later in Settings.</div>
        {comparing && <CompareSheet id={comparing} close={() => (setComparing(null), void load())} />}
      </Shell>
    );
  }

  if (screen === "choose") {
    const n = going.length;
    return (
      <Shell step={step} onClose={onClose} dep={dep}>
        <h1 ref={title} tabIndex={-1}>What should come?</h1>
        <p className="lede">{here("Turn on what this PC should have. Pigeon remembers the rest, and doesn’t ask again.")}</p>
        <div className="checklist rows scroll">
          {view.more && <Row row={moreRow(view.more, "You can bring the rest in Settings.")} />}
          {items.map((i) => (
            <Row key={i.id} row={{ icon: iconOf(i.kind), title: nameOf(i, items), detail: [i.what, runs(i), i.need.state === "ready" ? null : i.need.text, i.keys ? "Its keys come locked" : null, i.change === "update" ? "Brings the older copy here up to date" : null].filter(Boolean).map((s) => s!.replace(/\.$/, "")).join(". ") || (i.kind === "skill" ? "Skill" : i.kind === "command" ? "Command" : "What it has learned") }}>
              <Toggle
                label={nameOf(i, items)}
                checked={!!picked?.has(i.id)}
                disabled={!!busy}
                onChange={(on) => {
                  const next = new Set(picked);
                  if (on) next.add(i.id);
                  else next.delete(i.id);
                  setPicked(next);
                }}
              />
            </Row>
          ))}
        </div>
        {problem}
        <div className="row-actions">
          <Button kind="primary" className="btn-lg" disabled={!!busy} onClick={() => void bring()}>
            {busy === "bring" && <Spinner size={14} />}
            {busy === "bring" ? "Bringing them…" : n ? `Bring ${n}` : "Bring none"}
          </Button>
          {n < items.length && <Button kind="plain" disabled={!!busy} onClick={() => setPicked(new Set(items.map((i) => i.id)))}>Turn all on</Button>}
          <Button
            kind="plain"
            disabled={!!busy}
            onClick={() => {
              // (Nothing turned on: as if you hadn't chosen.)
              if (!n) setPicked(null);
              setChoosing(false);
            }}
          >
            Back
          </Button>
        </div>
        <div className="foot">{here(promise(going))}</div>
      </Shell>
    );
  }

  const rows = [...comingRows(going), ...more];
  const left = leftRow(view.left);
  const different = alreadyRows(null, view.items);
  const from = sources(items);
  const none = view.state !== "ready" && !more.length;
  return (
    <Shell step={step} onClose={onClose} dep={dep}>
      <h1 ref={title} tabIndex={-1}>The rest of your setup</h1>
      <p className="lede">{here(none ? NOT_READY[view.state as keyof typeof NOT_READY] : items.length && !going.length && !more.length ? "You turned all of it off. It stays in Settings, in case." : view.more && !rows.length ? `${view.more} is still sending its things.` : rows.length ? `What ${from.length === 1 ? `${from[0]} has` : "your other PCs have"} that this PC doesn’t.` : "Everything your other PCs have is already here.")}</p>
      {(rows.length > 0 || left || view.more) && (
        <div className="checklist rows scroll">
          {view.more && <Row row={moreRow(view.more, "It shows here when it arrives.")} />}
          {rows.map((r) => (
            <Row key={r.key} row={r}>{button(r)}</Row>
          ))}
          {left && (
            <Row row={left}>
              {view.left.length > 1 && <Button kind="plain" aria-expanded={why} onClick={() => setWhy(!why)}>{why ? "Hide" : "Why?"}</Button>}
            </Row>
          )}
          {why && view.left.map((l, i) => <Row key={`left-${i}`} row={{ icon: iconOf(l.kind), title: l.name, detail: l.why }} />)}
        </div>
      )}
      {problem}
      <div className="row-actions">
        {rows.length || items.length ? (
          <>
            <Button kind="primary" className="btn-lg" disabled={!!busy} onClick={() => void bring()}>
              {busy === "bring" && <Spinner size={14} />}
              {busy === "bring" ? "Bringing them…" : rows.length ? "Bring them" : "Continue"}
            </Button>
            {items.length > 0 && <Button kind="plain" disabled={!!busy} onClick={() => (setPicked(picked ?? new Set()), setChoosing(true))}>Choose…</Button>}
            <Button kind="plain" disabled={!!busy} onClick={() => onDone({ later: true })}>Not now</Button>
          </>
        ) : (
          <Button kind="primary" className="btn-lg" onClick={() => (different.length || already.length ? setDone({ ok: true, done: [], failed: [] }) : onDone({ later: !!view.more || none && view.state !== "none" && view.state !== "no-store" }))}>Continue</Button>
        )}
      </div>
      {rows.length > 0 && <div className="foot">{here(promise(going))}</div>}
    </Shell>
  );
}

/** Both side by side. A key is never shown, only that it's another one. */
export function CompareSheet({ id, close }: { id: string; close: () => void }) {
  const [c, setC] = useState<RestCompare | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = useId();
  const box = useRef<HTMLDivElement>(null);
  const done = useRef(close);
  done.current = close;
  useEffect(() => void api.rest.different(id).then(setC, () => setC(null)), [id]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && done.current();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      requestAnimationFrame(() => !box.current && before?.isConnected && before.focus());
    };
  }, []);
  const trap = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab") return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    const at = all.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    all[(at + (e.shiftKey ? all.length - 1 : 1) + (at < 0 && e.shiftKey ? 1 : 0)) % all.length]?.focus();
  };
  const choose = async (which: "mine" | "theirs") => {
    setBusy(true);
    const r = await api.rest.choose(id, which).catch(() => null);
    setBusy(false);
    if (r?.ok) return close();
    setError(r?.err ?? r?.failed[0]?.why ?? "Something went wrong. Try again.");
  };
  const differ = c?.lines.filter((l) => !l.same) ?? [];
  const same = (c?.lines.length ?? 0) - differ.length;
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={box} tabIndex={-1} className="s-dialog rest-compare" role="dialog" aria-modal="true" aria-labelledby={label} onKeyDown={trap}>
        <h2 id={label}>{c ? `${c.name} on both PCs` : "Compare"}</h2>
        {c === undefined && <p className="s-detail" role="status"><Spinner size={12} /> Looking at both.</p>}
        {c === null && <p className="s-detail">It couldn’t be compared right now. Try again in a moment.</p>}
        {c && (
          <table>
            <thead>
              <tr>
                <td />
                <th scope="col">{here("This PC")}</th>
                <th scope="col">{c.from}</th>
              </tr>
            </thead>
            <tbody>
              {differ.map((l) => (
                <tr key={l.label}>
                  <th scope="row">{l.label}</th>
                  <td>{l.here ?? "Not there"}</td>
                  <td>{l.there ?? "Not there"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {c && same > 0 && <p className="s-detail">{plural(same, "other part")} {same === 1 ? "is" : "are"} the same.</p>}
        {error && <p className="s-detail s-warn" role="alert">{here(error)}</p>}
        <div className="s-actions-row">
          {c ? (
            <>
              <Button disabled={busy} onClick={() => void choose("theirs")}>{`Use ${c.from}’s`}</Button>
              <Button kind="primary" disabled={busy} onClick={() => void choose("mine")}>{here("Keep this PC’s")}</Button>
            </>
          ) : (
            <Button onClick={close}>Close</Button>
          )}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ Settings > Sync & folders

function SettingRow({ label, detail, children }: { label: string; detail?: string; children?: ReactNode }) {
  return (
    <div className="s-row">
      <div className="s-text">
        <div className="s-label">{label}</div>
        {detail && <div className="s-detail">{here(detail)}</div>}
      </div>
      {children}
    </div>
  );
}
function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="s-group">
      {title && <div className="s-group-title">{here(title)}</div>}
      <div className="s-card">{children}</div>
    </section>
  );
}

export function SetupRestSettings() {
  const [view, setView] = useState<RestView | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [comparing, setComparing] = useState<string | null>(null);
  const load = useCallback(() => api.rest.compare().then(setView, () => setSaid("It couldn’t be looked at right now.")), []);
  useEffect(() => void load(), [load]);
  const again = !!view?.more && !busy;
  useEffect(() => {
    if (!again) return;
    const t = setInterval(() => void api.rest.compare().then(setView, () => {}), AGAIN_MS);
    return () => clearInterval(t);
  }, [again]);
  const work = async (fn: () => Promise<string | null | undefined>) => {
    setBusy(true);
    setSaid(null);
    const r = await fn().catch(() => "Something went wrong. Try again.");
    await load();
    setSaid(r ?? null);
    setBusy(false);
  };
  if (!view) return <div className="s-detail" role="status">{said ?? "Looking at what your other PCs have…"}</div>;
  const bring = (ids: string[]) =>
    work(async () => {
      const r = await api.rest.bring(ids);
      const got = r.done.length ? `${r.done.length === 1 ? `${r.done[0].name === "memory" ? "Claude’s memory" : r.done[0].name} is` : `${r.done.length} things are`} here now.` : "";
      return [r.err, got, ...r.failed.map((f) => `${f.name}: ${f.why}`)].filter(Boolean).join(" ");
    });
  const items = coming(view);
  const other = view.items.filter((i) => i.change === "different");
  const away = view.items.filter((i) => i.off);
  const about = (i: RestItem) => [i.change === "update" ? "An older copy is here" : i.change === "join" ? "Is joined with what is here" : null, i.what, runs(i), i.need.state === "ready" ? null : i.need.text, i.from].filter(Boolean).join(SEP);
  return (
    <>
      <Group>
        <SettingRow label={"Claude’s skills and settings"} detail={here(`Skills, commands, plugins, memory and servers you set up on this PC, on your other PCs too. Never for anyone you share a workspace with.${!view.sharing && view.here.length && view.state === "ready" ? ` ${plural(view.here.length, "thing")} ${view.here.length === 1 ? "is" : "are"} only here now.` : ""}`)}>
          <Toggle
            label={"Claude’s skills and settings"}
            checked={view.sharing}
            disabled={busy || view.state === "none"}
            onChange={(on) =>
              void work(async () => {
                const r = await api.rest.share(on);
                return r.err ?? (on && r.sent ? `${plural(r.sent, "thing")} went to your other PCs.` : null);
              })
            }
          />
        </SettingRow>
        {view.undo && (
          <SettingRow label="Last brought" detail={`${view.undo.names.slice(0, 4).map((n) => (n === "memory" ? "Claude’s memory" : n)).join(", ")}${view.undo.names.length > 4 ? ` and ${view.undo.names.length - 4} more` : ""}${SEP}${ago(view.undo.when)}`}>
            <Button
              disabled={busy}
              onClick={() =>
                void work(async () => {
                  const r = await api.rest.undo();
                  return r.err ?? (r.left.length ? `Undone. ${r.left.join(", ")} changed since, so left as ${r.left.length === 1 ? "it is" : "they are"}.` : "Undone.");
                })
              }
            >
              Undo
            </Button>
          </SettingRow>
        )}
      </Group>
      <div className="s-detail" role="status">{here(said ?? (view.state !== "ready" ? NOT_READY[view.state] : view.more ? `${view.more} is still sending its things. More is still coming.` : !items.length && !other.length ? "Everything your other PCs have is here." : ""))}</div>
      {items.length > 0 && (
        <Group title="On your other PCs, not on this PC">
          {items.map((i) => (
            <SettingRow key={i.id} label={nameOf(i, items)} detail={about(i)}>
              <Button kind="plain" disabled={busy} aria-label={`Not on this ${pcWord()}: ${i.name}`} onClick={() => void work(async () => void (await api.rest.keepOff([i.id])))}>Not here</Button>
              <Button disabled={busy} aria-label={`Bring ${i.name}`} onClick={() => void bring([i.id])}>Bring</Button>
            </SettingRow>
          ))}
        </Group>
      )}
      {items.length > 1 && (
        <div className="s-actions">
          <Button kind="primary" disabled={busy} onClick={() => void bring(items.map((i) => i.id))}>Bring them all</Button>
        </div>
      )}
      {other.length > 0 && (
        <Group title="Different on your other PCs">
          {other.map((i) => (
            <SettingRow key={i.id} label={nameOf(i, other)} detail={`${i.kept ? "You kept this PC’s" : "This PC’s is kept until you choose"}${SEP}${i.from}`}>
              <Button disabled={busy} aria-label={`Compare ${i.name}`} onClick={() => setComparing(i.id)}>Compare</Button>
            </SettingRow>
          ))}
        </Group>
      )}
      {away.length > 0 && (
        <Group title="Not on this PC, as you chose">
          {away.map((i) => (
            <SettingRow key={i.id} label={nameOf(i, away)} detail={about(i)}>
              <Button disabled={busy} aria-label={`Bring ${i.name}`} onClick={() => void bring([i.id])}>Bring</Button>
            </SettingRow>
          ))}
        </Group>
      )}
      {view.left.length > 0 && (
        <Group title="Can’t come or go">
          {view.left.map((l, i) => (
            <SettingRow key={i} label={l.name} detail={l.why} />
          ))}
        </Group>
      )}
      {comparing && <CompareSheet id={comparing} close={() => (setComparing(null), void load())} />}
    </>
  );
}
