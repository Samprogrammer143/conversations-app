// Your projects' files on every PC: bringing them here (Figma S4b), choosing which follow you (P5),
// what goes up from one (P5b), and the card over the message box while one is on its way (P2, P2b).
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { BringRow, FollowChoice, FollowLook, FollowProject, FollowView, KeptFile } from "../../../shared/follow";
import { AppMark } from "../../components/AppMark";
import { Icon } from "../../components/Icon";
import { Button, IconButton, Spinner } from "../../components/controls";
import { slots } from "../../lib/slots";
import { api } from "../../lib/api";
import { ago, plural } from "../../lib/format";
import { pcWord } from "../../lib/platform";
import { useStore } from "../../lib/store";
import { Foot, GuideActions, Heading, Problem, Row } from "./parts";
import type { StepProps } from "./steps";
import { useLive } from "./use";

/** (The words say PC; on a Mac it's a Mac.) */
const ours = (s: string) => s.replace(/\b(this|This) PC\b/g, `$1 ${pcWord()}`);
export const sizeOf = (b: number) => (b < 1000 ? `${b} bytes` : b < 1e6 ? `${Math.round(b / 1e3)} KB` : b < 1e9 ? `${Math.round(b / 1e6)} MB` : `${(b / 1e9).toFixed(1)} GB`);
const failed = "Something went wrong. Try again.";
const LOT = 20e9;

export const useFollow = (): FollowView | null => useLive(() => api.follow.view(), "follow");

/** One thing at a time, and whatever goes wrong is said. */
function useWork() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (what: string, fn: () => Promise<{ ok: boolean; err?: string } | void>): Promise<boolean> => {
    if (busy) return false;
    setBusy(what);
    setError(null);
    try {
      const r = await fn();
      if (r && !r.ok) setError(ours(r.err ?? failed));
      return !r || r.ok;
    } catch (e) {
      // (What the app says itself is a sentence; anything else isn't for you.)
      const said = (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
      setError(/^[A-Z][^:{}\\/]{8,160}\.$/.test(said) ? ours(said) : failed);
      return false;
    } finally {
      setBusy(null);
    }
  };
  return { busy, error, run, setError };
}

const unsavedText = (u: NonNullable<BringRow["unsaved"]>) => `${u.changed ? plural(u.changed, "change") : plural(u.ahead, "version")} not on GitHub yet ${(u.changed || u.ahead) === 1 ? "stays" : "stay"} on ${u.pc}.`;

// ---------------------------------------------------------------- S4b

/** "Your projects come too" on a PC that joins; on a first PC, which of its projects should follow you. */
export function ProjectsStep(p: StepProps) {
  return p.state.why === "new" ? <Keep done={p.next} later={p.skip} back={p.back} /> : <Bring {...p} />;
}

function Bring({ next, skip, back }: StepProps) {
  const view = useFollow();
  const [rows, setRows] = useState<BringRow[] | null>(null);
  const { busy, error, run, setError } = useWork();
  // (Not now: they don't come by themselves either.)
  const later = () => (void api.follow.everyday(false, [], []).catch(() => {}), skip());
  useEffect(() => void api.follow.bringList().then(setRows, () => setError(failed)), [view?.state, view?.projects.length]);
  const other = view?.otherPc ?? `your other ${pcWord()}`;
  const go = rows?.filter((r) => r.from === "git" || r.from === "saved") ?? [];
  const pick = (id: string | null) =>
    void run("pick", async () => {
      const r = await api.follow.bringPick(id);
      if (r) setRows(r);
    });
  if (!rows)
    return (
      <>
        <Heading title="Your projects come too" />
        {error ? <Problem text={error} /> : <p className="lede" role="status"><Spinner size={14} /> Looking at your projects.</p>}
        <GuideActions back={back}>
          <Button kind="plain" onClick={skip}>Not now</Button>
        </GuideActions>
      </>
    );
  const text = (r: BringRow) =>
    r.from === "here" ? ours(r.shown ? `Already on this PC, in ${r.shown}` : "Already on this PC") : r.from === "none" ? "This folder isn’t on GitHub, so only its chats come." : r.shown!;
  return (
    <>
      <Heading title="Your projects come too">{rows.some((r) => r.from !== "none") ? `Each keeps its own folder, in the same place as on ${other}.` : rows.length ? `Their chats are here. Their files are only on ${other} for now.` : `There are no projects on ${other} yet. They come by themselves when there are.`}</Heading>
      {rows.length > 0 && (
        <div className="checklist scroll">
          {rows.map((r) => (
            <Row key={r.id} icon={r.from === "none" ? "monitor" : "folder"} title={r.label} detail={<>{text(r)}{r.unsaved && r.from !== "here" && <><br />{unsavedText(r.unsaved)}</>}</>}>
              {r.from !== "none" && (
                <Button kind="plain" disabled={!!busy} aria-label={`Change where ${r.label} is`} onClick={() => pick(r.id)}>
                  Change…
                </Button>
              )}
            </Row>
          ))}
        </div>
      )}
      <Problem text={error} />
      <GuideActions back={back}>
        {go.length ? (
          <>
            <Button kind="primary" disabled={!!busy} onClick={() => void run("bring", () => api.follow.bring(go.map((r) => r.id))).then((ok) => ok && (void api.guide.mark("projects", "done"), next()))}>
              {`Download ${plural(go.length, "project")}`}
            </Button>
            <Button kind="plain" disabled={!!busy} onClick={() => pick(null)}>One folder for all…</Button>
            <Button kind="plain" disabled={!!busy} onClick={later}>Not now</Button>
          </>
        ) : (
          <Button kind="primary" onClick={() => (void api.guide.mark("projects", "done"), next())}>Continue</Button>
        )}
      </GuideActions>
      {go.length > 0 && <Foot>{`It carries on while you work. Changes not saved to GitHub yet stay on ${other}.`}</Foot>}
    </>
  );
}

// ---------------------------------------------------------------- P5 and P5b

const about = (p: FollowProject): string => {
  if (p.cannot) return p.cannot;
  if (!p.size) return "Counting its files…";
  const { files, bytes, minutes } = p.size;
  return [files ? plural(files, "file") : "No files yet", files ? sizeOf(bytes) : null, p.size.private ? `${p.size.private} ${p.size.private === 1 ? "is" : "are"} private` : null, minutes >= 5 ? (minutes >= 100 ? `about ${plural(Math.round(minutes / 60), "hour")}` : `about ${minutes} minutes`) : null].filter(Boolean).join(" · ");
};
/** One with its own repository that has something for you all the same: its key files go by Pigeon. */
const needsYou = (p: FollowProject) => p.state === "stopped" || !!p.gone || !!p.ask || p.asks.length > 0 || p.lost.length > 0;
const standing = (p: FollowProject): string => {
  if (p.gone) return p.goneFrom === "there" ? `${plural(p.gone, "file")} gone from GitHub. Remove them from this PC?` : `${plural(p.gone, "file")} gone from this PC. Remove them everywhere?`;
  if (p.asks.length) return `${plural(p.asks.length, "private file")} differ${p.asks.length === 1 ? "s" : ""} on two PCs. Choose which to use.`;
  if (p.lost.length) return `${plural(p.lost.length, "locked file")} can’t be opened on GitHub any more.`;
  if (p.state === "own") return p.why ?? (p.held.length ? `${plural(p.held.length, "private file")} couldn’t go yet` : "Already on GitHub. Its private files go locked.");
  if (p.state === "saving") return "Saving now";
  if (p.state === "stopped" || p.state === "waiting") return p.why ?? "Waiting";
  if (p.held.length) return `Saved, but ${plural(p.held.length, "file")} couldn’t go yet`;
  return p.at ? `Saved for your other PCs ${ago(p.at)}` : "Saved for your other PCs";
};

const long = (minutes: number) => (minutes >= 100 ? `about ${plural(Math.round(minutes / 60), "hour")}` : minutes >= 5 ? `about ${minutes} minutes` : null);
/** "84 GB, so about 11 hours to upload" */
const much = (s: NonNullable<FollowProject["size"]>) => (s.bytes > 2e9 ? sizeOf(s.bytes) : plural(s.files, "file"));

/** "Keep your projects on every PC?" (K1): asked once. All are ticked, but for a very big one. */
function Keep({ done, later, back }: { done: () => void; later: () => void; back?: () => void }) {
  const view = useFollow();
  /** What you changed: ticked or not, and what you chose about its files. */
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [choices, setChoices] = useState<Record<string, Record<string, FollowChoice>>>({});
  const [open, setOpen] = useState<string | null>(null);
  const { busy, error, run } = useWork();
  useEffect(() => void api.follow.count(), []);
  if (!view) return <p className="lede" role="status"><Spinner size={14} /> Looking at your projects.</p>;
  const here = view.projects.filter((p) => p.folder);
  const off = here.filter((p) => p.state === "off" && !p.quiet && (p.cannot || !p.size || p.size.files));
  const stuck = here.filter((p) => p.state !== "off" && needsYou(p));
  const already = here.filter((p) => p.state !== "off" && !needsYou(p)).map((p) => p.label);
  const opened = open ? off.find((p) => p.id === open) : null;
  if (opened)
    return <GoesUp project={opened} start={choices[opened.id] ?? {}} back={() => setOpen(null)} add={(c) => (setChoices({ ...choices, [opened.id]: c }), setTicks({ ...ticks, [opened.id]: true }), setOpen(null))} />;
  const can = (p: FollowProject) => !p.cannot && !!p.size;
  const on = (p: FollowProject) => can(p) && (ticks[p.id] ?? (!p.size!.huge && !p.unticked));
  const chosen = off.filter(on);
  const counting = off.some((p) => !p.cannot && !p.size);
  const detail = (p: FollowProject) => {
    if (p.cannot) return "It holds more than one project, so it can’t be kept whole.";
    if (!p.size) return "Counting its files…";
    if (p.size.huge) return `${much(p.size)}${long(p.size.minutes) ? `, so ${long(p.size.minutes)} to upload` : ""}. Keep it too?`;
    const locked = p.size.private;
    return [plural(p.size.files, "file"), sizeOf(p.size.bytes), locked ? `${locked} ${locked === 1 ? "is private, so it’s" : "are private, so they’re"} locked` : null, p.syncedBy ? `also in ${p.syncedBy}` : null].filter(Boolean).join(" · ");
  };
  const bytes = chosen.reduce((s, p) => s + p.size!.bytes, 0);
  return (
    <>
      <Heading title={ours("Keep your projects on every PC?").replace("every PC", `every ${pcWord()}`)}>Their files come with you, like your chats.</Heading>
      <div className="checklist scroll keep">
        {off.map((p) => (
          <div key={p.id} className="check-row with-action">
            <button type="button" role="checkbox" className="tick" aria-checked={on(p)} aria-label={`Keep ${p.label}`} disabled={!can(p) || !!busy} onClick={() => setTicks({ ...ticks, [p.id]: !on(p) })}>
              {on(p) && <Icon name="check" size={12} />}
            </button>
            <div className="text">
              <div className="t1">{p.label}</div>
              <div className="t2">{detail(p)}</div>
            </div>
            {can(p) && <Button kind="plain" disabled={!!busy} aria-label={`See the files of ${p.label}`} onClick={() => setOpen(p.id)}>See files</Button>}
          </div>
        ))}
        {stuck.map((p) => <Row key={p.id} icon="triangle-alert" title={p.label} detail={ours(standing(p))} />)}
        {already.length > 0 && <Row icon="check" title={already.length > 6 ? `${already.slice(0, 6).join(", ")} and ${already.length - 6} more` : already.join(", ")} detail={already.length === 1 ? "It already comes with you. Nothing to do." : "These already come with you. Nothing to do."} />}
        {!off.length && !already.length && !stuck.length && <Row icon="folder" title="No projects yet" detail="Make one with the + beside Projects." />}
      </div>
      {!view.safe && chosen.some((p) => p.size!.private) && <p className="lede small">Private files wait on this {pcWord()} until you’ve saved a recovery phrase, or a second PC has your keys.</p>}
      {bytes > LOT && <p className="lede small">{`That’s ${sizeOf(bytes)}. GitHub is not made for this much: it may ask you to use less.`}</p>}
      <Problem text={error} />
      <GuideActions back={back}>
        {off.length ? (
          <>
            <Button
              kind="primary"
              disabled={!!busy || counting || !chosen.length}
              onClick={() => void run("keep", () => api.follow.everyday(true, chosen.map((p) => ({ id: p.id, choices: choices[p.id] ?? {} })), off.filter((p) => !on(p)).map((p) => p.id))).then((ok) => ok && done())}
            >
              {busy === "keep" && <Spinner size={14} />}
              {busy === "keep" ? "Starting…" : `Keep ${plural(chosen.length, "project")}`}
            </Button>
            <Button kind="plain" disabled={!!busy} onClick={() => (void api.follow.everyday(false, [], []).catch(() => {}), later())}>Not now</Button>
          </>
        ) : (
          <Button kind="primary" disabled={!!busy} onClick={() => void run("keep", () => (view.everyday.answer === "yes" || !back ? Promise.resolve() : api.follow.everyday(true, [], []))).then((ok) => ok && done())}>Continue</Button>
        )}
      </GuideActions>
      <Foot>Saved online in your own GitHub account. Only you can see them. New projects come too.</Foot>
    </>
  );
}

/** Which projects should follow you (P5). Nothing is ticked, and nothing goes up before Continue. */
function Which({ done, later, back, first }: { done: () => void; later: () => void; back?: () => void; first?: string }) {
  const view = useFollow();
  const [chosen, setChosen] = useState<Record<string, Record<string, FollowChoice>>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [managing, setManaging] = useState<string | null>(null);
  const { busy, error, run } = useWork();
  useEffect(() => void api.follow.count(), []);
  // Asked for from one project: that one first.
  const began = useRef(false);
  useEffect(() => {
    const p = first && view?.projects.find((x) => x.id === first);
    if (!p || began.current) return;
    began.current = true;
    if (p.state === "off" && !p.cannot) setOpen(p.id);
    else if ((p.state !== "own" || needsYou(p) || p.held.length) && p.state !== "off" && p.folder) setManaging(p.id);
  }, [first, view]);
  if (!view) return <p className="lede" role="status"><Spinner size={14} /> Looking at your projects.</p>;
  const here = view.projects.filter((p) => p.folder);
  const off = here.filter((p) => p.state === "off");
  const asks = (p: FollowProject) => p.state === "own" && (needsYou(p) || p.held.length > 0 || !!p.why);
  const own = here.filter((p) => p.state === "own" && !asks(p));
  const saved = here.filter((p) => p.state !== "off" && (p.state !== "own" || asks(p)));
  const opened = open ? here.find((p) => p.id === open) : null;
  const managed = managing ? here.find((p) => p.id === managing) : null;
  if (opened) return <GoesUp project={opened} start={chosen[opened.id] ?? {}} back={() => setOpen(null)} add={(c) => (setChosen({ ...chosen, [opened.id]: c }), setOpen(null))} />;
  if (managed) return <Manage project={managed} safe={view.safe} back={() => setManaging(null)} />;
  const n = Object.keys(chosen).length;
  const bytes = off.reduce((s, p) => s + (chosen[p.id] ? (p.size?.bytes ?? 0) : 0), 0);
  const names = own.map((p) => p.label);
  const secret = off.some((p) => chosen[p.id] && p.size && (p.size.private || p.size.big));
  return (
    <>
      <Heading title="Which projects should follow you?">Their files will be on every PC, like your chats.</Heading>
      <div className="checklist scroll">
        {view.lost && (
          <Row icon="triangle-alert" title={LOST[view.lost].title} detail={ours(LOST[view.lost].detail)}>
            <Button kind="plain" disabled={!!busy} onClick={() => void run("mend", () => api.follow.mend())}>{LOST[view.lost].act}</Button>
          </Row>
        )}
        {saved.map((p) => (
          <Row key={p.id} icon={needsYou(p) ? "triangle-alert" : "check"} title={p.label} detail={ours(standing(p))}>
            <Button kind="plain" aria-label={`See ${p.label}`} onClick={() => setManaging(p.id)}>See</Button>
          </Row>
        ))}
        {off.map((p) => (
          <Row key={p.id} icon={chosen[p.id] ? "check" : "folder"} title={p.label} detail={about(p)}>
            {!p.cannot &&
              (chosen[p.id] ? (
                <Button
                  kind="plain"
                  aria-label={`Take ${p.label} out again`}
                  onClick={() => {
                    const { [p.id]: _, ...rest } = chosen;
                    setChosen(rest);
                  }}
                >
                  Remove
                </Button>
              ) : (
                <Button kind="plain" aria-label={`Add ${p.label}`} onClick={() => setOpen(p.id)}>Add</Button>
              ))}
          </Row>
        ))}
        {own.length > 0 && <Row icon="check" title={names.length > 6 ? `${names.slice(0, 6).join(", ")} and ${names.length - 6} more` : names.join(", ")} detail="Already on GitHub. Nothing changes there." />}
        {!here.length && <Row icon="folder" title="No projects yet" detail="Make one with the + beside Projects." />}
      </div>
      {secret && !view.safe && <p className="lede small">Private files wait on this {pcWord()} until you’ve saved a recovery phrase, or a second PC has your keys.</p>}
      {bytes > LOT && <p className="lede small">{`That’s ${sizeOf(bytes)}. GitHub is not made for this much: it may ask you to use less.`}</p>}
      <Problem text={error} />
      <GuideActions back={back}>
        <Button
          kind="primary"
          disabled={!!busy}
          onClick={() => {
            if (!n) return done();
            void run("add", () => api.follow.add(Object.entries(chosen).map(([id, choices]) => ({ id, choices })))).then((ok) => ok && done());
          }}
        >
          {busy === "add" && <Spinner size={14} />}
          {busy === "add" ? "Adding…" : n || !first ? "Continue" : "Done"}
        </Button>
        {n > 0 && <Button kind="plain" disabled={!!busy} onClick={later}>Not now</Button>}
      </GuideActions>
      <Foot>They go to your own GitHub account, and only you can see them.</Foot>
    </>
  );
}

/** The one private repository is gone from GitHub, or was changed there. */
const LOST = {
  gone: { title: "Your private repository is gone from GitHub", detail: "Nothing on this PC is lost. Pigeon can make it again from here.", act: "Make it again" },
  changed: { title: "Your private repository was changed", detail: "Something other than Pigeon did that. It can be put right from this PC.", act: "Put it right" },
};

type Group = "ordinary" | "private" | "big" | "out";
const GROUPS: Record<Group, { icon: string; empty: string; text: string }> = {
  ordinary: { icon: "folder", empty: "No ordinary files", text: "In a private repository on GitHub" },
  private: { icon: "lock", empty: "No private files", text: "Locked first, so only your PCs can open them" },
  big: { icon: "cloud-download", empty: "No very big files", text: "Go up in pieces" },
  out: { icon: "x", empty: "Nothing left out", text: "Leave out any file you like" },
};

/** Its files, by group, and what you want done with each. */
function Groups({ look, set, disabled }: { look: FollowLook; set: (path: string, c: FollowChoice | null) => void; disabled?: boolean }) {
  const [open, setOpen] = useState<Group | null>(null);
  const n = look.counts;
  const bigs = look.files.filter((f) => f.kind === "big");
  const rows: { g: Group; title: string; detail: string; act: string | null }[] = [
    { g: "ordinary", title: n.ordinary ? plural(n.ordinary, "ordinary file") : GROUPS.ordinary.empty, detail: GROUPS.ordinary.text, act: n.ordinary ? (n.ordinary === 1 ? "See it" : "See them") : null },
    { g: "private", title: n.private ? plural(n.private, "private file") : GROUPS.private.empty, detail: n.private === 1 ? "Locked first, so only your PCs can open it" : GROUPS.private.text, act: n.private ? (n.private === 1 ? "See it" : "See them") : null },
    ...(n.big ? [{ g: "big" as const, title: plural(n.big, "very big file"), detail: n.big === 1 ? `${bigs[0].path.split("/").pop()}, ${sizeOf(bigs[0].size)}. Goes up in pieces.` : `${sizeOf(bigs.reduce((s, f) => s + f.size, 0))}. They go up in pieces.`, act: n.big === 1 ? "See it" : "See them" }] : []),
    { g: "out", title: n.out ? `${n.out} left out` : GROUPS.out.empty, detail: n.out ? "Not needed on your other PCs, or your choice" : GROUPS.out.text, act: n.out ? "See why" : "Choose…" },
  ];
  // "Choose…": every file, each with its own "Leave out".
  const inOpen = open === "out" ? (n.out ? [] : look.files) : look.files.filter((f) => f.kind === open);
  const whole = open === "out" ? (n.out ? look.out.length : look.files.length) : open ? n[open] : 0;
  const shownNow = open === "out" && n.out ? look.out.length : inOpen.length;
  if (open)
    return (
      <>
        <div className="checklist scroll files">
          {open === "out" && look.out.map((f) => (
            <Row key={f.path} icon="x" title={f.path} detail={f.why}>
              {f.yours && <Button kind="plain" disabled={disabled} aria-label={`Bring ${f.path} back in`} onClick={() => set(f.path, "in")}>Bring back</Button>}
            </Row>
          ))}
          {inOpen.map((f) => (
            <Row key={f.path} icon={GROUPS[f.kind].icon} title={f.path} detail={[sizeOf(f.size), f.why].filter(Boolean).join(" · ")}>
              <span className="acts">
                {f.kind === "ordinary" && <Button kind="plain" disabled={disabled} aria-label={`Lock ${f.path}`} onClick={() => set(f.path, "private")}>Lock</Button>}
                {f.kind === "private" && <Button kind="plain" disabled={disabled} aria-label={`Don’t lock ${f.path}`} onClick={() => set(f.path, "ordinary")}>Don’t lock</Button>}
                <Button kind="plain" disabled={disabled} aria-label={`Leave out ${f.path}`} onClick={() => set(f.path, "out")}>Leave out</Button>
              </span>
            </Row>
          ))}
          {whole > shownNow && <Row icon="file-text" title={`And ${whole - shownNow} more`} />}
        </div>
        <GuideActions>
          <Button kind="primary" onClick={() => setOpen(null)}>Done</Button>
        </GuideActions>
      </>
    );
  return (
    <div className="checklist">
      {rows.map((r) => (
        <Row key={r.g} icon={GROUPS[r.g].icon} title={r.title} detail={r.detail}>
          {r.act && <Button kind="plain" onClick={() => setOpen(r.g)}>{r.act}</Button>}
        </Row>
      ))}
    </div>
  );
}

/** "What goes up from Tax return" (P5b): seen before anything goes anywhere. */
function GoesUp({ project, start, back, add }: { project: FollowProject; start: Record<string, FollowChoice>; back: () => void; add: (c: Record<string, FollowChoice>) => void }) {
  const [choices, setChoices] = useState(start);
  const [look, setLook] = useState<FollowLook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let on = true;
    setBusy(true);
    void api.follow
      .look(project.id, choices)
      .then((r) => on && ("err" in r ? setError(ours(r.err)) : (setLook(r), setError(null))), () => on && setError(failed))
      .finally(() => on && setBusy(false));
    return () => void (on = false);
  }, [project.id, choices]);
  return (
    <>
      <Heading title={`What goes up from ${project.label}`}>Everything reaches your other PCs. You decide how.</Heading>
      {look ? (
        <Groups
          look={look}
          disabled={busy}
          set={(p, c) => {
            const { [p]: _, ...rest } = choices;
            setChoices(c ? { ...rest, [p]: c } : rest);
          }}
        />
      ) : (
        !error && <p className="lede" role="status"><Spinner size={14} /> Looking at every file.</p>
      )}
      {project.syncedBy && <p className="lede small">{`This folder is in ${project.syncedBy} too. Two programs saving the same files can make extra copies, so it’s best moved out of there first.`}</p>}
      <Problem text={error} />
      <GuideActions back={back}>
        <Button kind="primary" disabled={!look || busy} onClick={() => add(choices)}>Add project</Button>
      </GuideActions>
      <Foot>New files are checked too, also those a private chat makes. Unsure ones are locked.</Foot>
    </>
  );
}

/** One that follows you already: how it stands, what it asks, its files, and what was replaced. */
function Manage({ project: p, safe, back }: { project: FollowProject; safe: boolean; back: () => void }) {
  const [look, setLook] = useState<FollowLook | null>(null);
  const [kept, setKept] = useState<KeptFile[] | null>(null);
  const [showing, setShowing] = useState<"files" | "kept" | null>(null);
  const [stopping, setStopping] = useState(false);
  const { busy, error, run } = useWork();
  const load = useCallback(() => {
    void api.follow.look(p.id).then((r) => setLook("err" in r ? null : r), () => {});
    void api.follow.kept(p.id).then(setKept, () => {});
  }, [p.id]);
  useEffect(load, [load]);
  if (stopping)
    return (
      <>
        <Heading title={`Stop saving ${p.label}?`}>Its files stay on each PC, and in your GitHub account. They just won’t follow each other any more.</Heading>
        <Problem text={error} />
        <GuideActions>
          <Button kind="primary" disabled={!!busy} onClick={() => void run("stop", () => api.follow.stop(p.id)).then((ok) => ok && back())}>Stop saving it</Button>
          <Button kind="plain" onClick={() => setStopping(false)}>Keep saving it</Button>
        </GuideActions>
      </>
    );
  if (showing === "files" && look)
    return (
      <>
        <Heading title={`The files of ${p.label}`}>A file you lock now stays readable in the repository’s earlier versions.</Heading>
        <Groups look={look} disabled={!!busy} set={(path, c) => void run("choose", () => api.follow.choose(p.id, { [path]: c })).then(load)} />
        <Problem text={error} />
        <GuideActions back={() => setShowing(null)} />
      </>
    );
  if (showing === "kept")
    return (
      <>
        <Heading title="What was replaced or removed">Kept on this {pcWord()} for 30 days.</Heading>
        <div className="checklist scroll files">
          {kept?.map((k) => (
            <Row key={k.id} icon="file-text" title={k.path} detail={`${k.why === "removed" ? "Removed" : "Replaced"} ${ago(k.at)} · ${sizeOf(k.size)}`}>
              <Button kind="plain" disabled={!!busy} aria-label={`Put back ${k.path}`} onClick={() => void run("back", () => api.follow.putBack(k.id)).then(load)}>Put back</Button>
            </Row>
          ))}
        </div>
        <Problem text={error} />
        <GuideActions back={() => setShowing(null)} />
      </>
    );
  return (
    <>
      <Heading title={p.label}>{ours(standing(p))}</Heading>
      <div className="checklist scroll">
        {!!p.gone && (
          <Row icon="triangle-alert" title={ours(`${plural(p.gone, "file")} gone from ${p.goneFrom === "there" ? "GitHub" : "this PC"}`)} detail={ours(p.goneFrom === "there" ? "They’re still on this PC." : "They’re still on your other PCs.")}>
            <Button kind="plain" disabled={!!busy} onClick={() => void run("gone", () => api.follow.allowGone(p.id)).then(load)}>{p.goneFrom === "there" ? "Remove here" : "Remove everywhere"}</Button>
          </Row>
        )}
        {p.ask === "same" && (
          <Row icon="triangle-alert" title="Is it the same project?" detail="If it is, files that differ are both kept. If not, give this folder another name.">
            <Button kind="plain" disabled={!!busy} onClick={() => void run("same", () => api.follow.confirm(p.id, "same")).then(load)}>It’s the same</Button>
          </Row>
        )}
        {p.ask === "again" && (
          <Row icon="triangle-alert" title={ours("Save it again from this PC?")} detail="Its files here go up again. Nothing is removed.">
            <Button kind="plain" disabled={!!busy} onClick={() => void run("again", () => api.follow.confirm(p.id, "again")).then(load)}>Save again</Button>
          </Row>
        )}
        {p.ask === "first" && (
          <Row icon="cloud-upload" title={ours("Send it from this PC instead?")} detail="Only if your other PC won’t finish.">
            <Button kind="plain" disabled={!!busy} onClick={() => void run("first", () => api.follow.confirm(p.id, "first")).then(load)}>Send from here</Button>
          </Row>
        )}
        {p.lost.map((f) => (
          <Row key={f} icon="lock" title={f} detail="Its locked copy on GitHub is damaged.">
            <Button kind="plain" disabled={!!busy} onClick={() => void run("lost", () => api.follow.answer(p.id, f, "mine")).then(load)}>{ours("Save this PC’s version")}</Button>
          </Row>
        ))}
        {p.asks.map((a) => (
          <Row
            key={a.path}
            icon="lock"
            title={a.path}
            detail={
              <>
                {`Different on ${a.pc}`}
                <span className="links">
                  <button type="button" className="text-link" disabled={!!busy} onClick={() => void run("ask", () => api.follow.answer(p.id, a.path, "mine"))}>{ours("Keep this PC’s")}</button>
                  <button type="button" className="text-link" disabled={!!busy} onClick={() => void run("ask", () => api.follow.answer(p.id, a.path, "theirs"))}>Use the other</button>
                  <button type="button" className="text-link" disabled={!!busy} onClick={() => void run("ask", () => api.follow.answer(p.id, a.path, "separate"))}>Keep separate</button>
                </span>
              </>
            }
          />
        ))}
        {p.beside.map((b) => <Row key={b} icon="file-text" title={b} detail="You and another PC both changed it, so both are kept." />)}
        {p.held.filter((h) => !p.lost.includes(h.path)).slice(0, 50).map((h) => <Row key={h.path} icon="clock" title={h.path} detail={ours(h.why)} />)}
        {!safe && p.held.length > 0 && (
          <Row icon="lock" title="Save a recovery phrase" detail="Then your private files go up too.">
            <Button kind="plain" onClick={() => void api.app.showSettings("devices")}>Open Settings</Button>
          </Row>
        )}
        <Row icon="folder" title={look ? plural(look.counts.ordinary + look.counts.private + look.counts.big, "file") : "Its files"} detail={look ? `${sizeOf(look.bytes)} · ${look.counts.private} private` : "Looking at them…"}>
          <Button kind="plain" disabled={!look} onClick={() => setShowing("files")}>See them</Button>
        </Row>
        {!!kept?.length && (
          <Row icon="history" title="What was replaced or removed" detail={`${plural(kept.length, "copy", "copies")} from the last 30 days`}>
            <Button kind="plain" onClick={() => setShowing("kept")}>See them</Button>
          </Row>
        )}
      </div>
      <Problem text={error} />
      <GuideActions back={back}>
        <Button kind="primary" disabled={!!busy || p.state === "saving"} onClick={() => void run("sync", () => api.follow.sync(p.id)).then(load)}>{p.state === "saving" || busy === "sync" ? "Saving…" : "Save now"}</Button>
        {p.state !== "own" && <Button kind="plain" disabled={!!busy} onClick={() => setStopping(true)}>Stop saving…</Button>}
      </GuideActions>
    </>
  );
}

/** The same in the main window, over the chats (from a project's menu, or "Put them on GitHub"). */
export function FollowSheet() {
  const asked = useStore((s) => s.following);
  const view = useFollow();
  // K1 comes by itself, once, and never over something else.
  const offer = !!view?.everyday.offer;
  useEffect(() => {
    if (!offer) return;
    const look = () => !useStore.getState().following && !document.querySelector(".scrim, [role=menu], [role=dialog]") && useStore.setState({ following: { id: null } });
    const t = setTimeout(look, 1500);
    const again = setInterval(look, 5000);
    return () => (clearTimeout(t), clearInterval(again));
  }, [offer]);
  return asked && view ? <Sheet key={asked.id ?? ""} id={asked.id} everyday={!asked.id && view.everyday.answer !== "yes" && view.projects.some((p) => p.folder && p.state === "off")} /> : null;
}
function Sheet({ id, everyday }: { id: string | null; everyday: boolean }) {
  // (Which of the two it is stays as it was when it opened.)
  const [keep] = useState(everyday);
  const label = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = () => {
    // (Closing the question is "Not now": it isn't asked twice. A project's menu, and Settings, still have it.)
    if (keep) void api.follow.view().then((v) => (v.everyday.offer ? api.follow.everyday(false, [], []) : undefined)).catch(() => {});
    useStore.setState({ following: null });
  };
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      requestAnimationFrame(() => before?.isConnected && before.focus());
    };
  }, []);
  // Tab stays inside (it's modal).
  const trap = (e: React.KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.key === "Escape") return close();
    if (e.key !== "Tab") return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (at > 0 && at < all.length - 1) return;
    if (at === 0 && !e.shiftKey && all.length > 1) return;
    if (at === all.length - 1 && e.shiftKey && all.length > 1) return;
    e.preventDefault();
    all[e.shiftKey ? all.length - 1 : 0]?.focus();
  };
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={box} className="s-dialog follow-sheet welcome-window first-run guide" role="dialog" aria-modal="true" aria-label={keep ? `Keep your projects on every ${pcWord()}?` : "Which projects should follow you?"} id={label} onKeyDown={trap}>
        <div className="fitted">
          <IconButton icon="x" label="Close" className="close" onClick={close} />
          <div className="welcome-icon">
            <AppMark size={72} />
          </div>
          {keep ? <Keep done={close} later={close} /> : <Which done={close} later={close} first={id ?? undefined} />}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- P2 and P2b

const left = (s: number) => (s < 60 ? "less than a minute left" : `about ${plural(Math.round(s / 60), "minute")} left`);

/** Over the message box, for a chat whose project isn't on this PC (null: it is, or nothing can be said). */
export function ProjectCard({ projectId }: { projectId: string | null }) {
  const view = useFollow();
  const { busy, error, run } = useWork();
  const p = projectId ? view?.projects.find((x) => x.id === projectId) : undefined;
  if (!view || !p || p.hasChatFolder || (p.folder && p.files.came === null)) return null;
  const other = p.files.pc ?? view.otherPc ?? `your other ${pcWord()}`;
  // (On a phone: that PC by its name, no folders to choose from, and another PC to use.)
  const here = slots.here?.();
  const mine = (s: string) => (here ? s.replace(/\bthis PC\b/g, here).replace(/\bThis PC\b/g, here) : ours(s));
  const Other = slots.otherPc;
  const choose = (label: string) => slots.here ? (Other ? <Other /> : null) : (
    <Button kind="plain" disabled={!!busy} onClick={() => void run("pick", async () => {
      const r = await api.follow.bringPick(p.id);
      // (An empty folder, or one to put it in: then it still has to come.)
      const at = r?.find((x) => x.id === p.id);
      if (at?.from === "git" || at?.from === "saved") return api.follow.bring([p.id]);
    })}>{label}</Button>
  );
  const card = (icon: ReactNode, title: string, detail: string, acts: ReactNode) => (
    <div className="project-card" role="status">
      {icon}
      <div className="text">
        <div className="t1">{title}</div>
        <div className="t2" data-error={!!error || undefined}>{error ?? detail}</div>
      </div>
      {acts}
    </div>
  );
  if (p.state === "coming")
    return card(<Spinner size={14} />, mine(`Getting ${p.label} ready on this PC`), `Downloading its files${p.progress?.left != null ? ` · ${left(p.progress.left)}` : ""}. You can write your message now.`, choose("I already have it…"));
  if (p.folder) return card(<Icon name="check" size={18} />, "The files are here", `${plural(p.files.came!, "file")} from ${other}. Claude can use ${p.files.came === 1 ? "it" : "them"} now.`, null);
  if (p.state === "waiting") return card(<Icon name="triangle-alert" size={18} />, `${p.label} isn’t here yet`, mine(p.why ?? "It didn’t finish."), <>{choose("Choose a folder…")}<Button kind="primary" disabled={!!busy} onClick={() => void run("bring", () => api.follow.bring([p.id]))}>Try again</Button></>);
  if (p.files.asked) {
    const cancel = <Button kind="plain" disabled={!!busy} onClick={() => void run("cancel", () => api.follow.cancelAsk(p.id))}>Cancel</Button>;
    if (p.files.no === "wide") return card(<Icon name="triangle-alert" size={18} />, "This folder can’t come", `On ${other} it holds more than one project, so it can’t be kept whole.`, cancel);
    if (p.files.no === "off") return card(<Icon name="monitor" size={18} />, `${other} asks you there first`, "You stopped saving this project. Right-click it there to keep it on every PC.", cancel);
    if (p.files.no === "big") return card(<Icon name="monitor" size={18} />, `${other} asks you there first`, "The files are very big. Right-click the project there to keep it on every PC.", cancel);
    if (p.files.sending) return card(<Spinner size={14} />, "The files are on their way", `${other} is sending them. There’s nothing to press.`, cancel);
    return card(<Icon name="clock" size={18} />, `The files come when ${other} is on`, "Turn it on and open Pigeon there. There’s nothing to press.", cancel);
  }
  if (p.files.theirs && p.state === "only")
    return card(<Icon name="monitor" size={18} />, `These files are on ${p.files.theirs}`, "It isn’t one of your PCs, so they can’t come by themselves. You can chat already.", choose("I already have it…"));
  const online = p.state === "away" && !p.files.sending;
  return card(
    <Icon name="monitor" size={18} />,
    online ? mine("These files aren’t on this PC yet") : `These files are still on ${other}`,
    online && p.unsaved ? unsavedText(p.unsaved) : "You can chat already. Bring them here when Claude needs them.",
    <Button kind="primary" disabled={!!busy} onClick={() => void run("bring", () => api.follow.askOther(p.id))}>Bring them here</Button>,
  );
}

// ---------------------------------------------------------------- Settings > Sync & folders

/** Which projects follow you, in a line: the rest is in the main window's sheet. */
export function FollowSettings() {
  const view = useFollow();
  const { busy, error, run } = useWork();
  if (!view) return null;
  const on = view.projects.filter((p) => ["saved", "saving", "waiting", "stopped"].includes(p.state) && p.folder);
  const stuck = view.projects.filter((p) => p.folder && p.state !== "off" && needsYou(p));
  const text = error ?? (view.lost ? ours(`${LOST[view.lost].title}. ${LOST[view.lost].detail}`) : null) ?? view.problem ?? (stuck.length ? `${stuck.map((p) => p.label).join(", ")} ${stuck.length === 1 ? "needs" : "need"} a look.` : on.length ? `${plural(on.length, "project")} from this ${pcWord()} ${on.length === 1 ? "is" : "are"} on all of them.` : "None yet. Choose which should follow you, and see what goes up first.");
  return (
    <section className="s-group">
      <div className="s-group-title">On all your PCs</div>
      <div className="s-card">
        <div className="s-row">
          <div className="s-text">
            <div className="s-label">Your projects</div>
            <div className="s-detail">{text}</div>
          </div>
          {view.lost && <Button disabled={!!busy} onClick={() => void run("mend", () => api.follow.mend())}>{LOST[view.lost].act}</Button>}
          <Button onClick={() => void api.follow.open()}>Projects…</Button>
        </div>
      </div>
    </section>
  );
}
