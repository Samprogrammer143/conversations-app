// Settings > PCs & phones (Figma I1 to I5): what your chats, passwords and keys are on, letting
// another one in, taking one off, and the words for when every PC is gone.

import { useEffect, useRef, useState } from "react";
import type { DeviceList, PasswordSyncStatus } from "../../../shared/api";
import type { WorkspaceInfo } from "../../../shared/types";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { Button } from "../../components/controls";
import { Icon } from "../../components/Icon";
import { api } from "../../lib/api";
import { isMac } from "../../lib/keys";
import { pcWord } from "../../lib/platform";
import { Dialog, errorText, Group, LinkRow, longDay, Row, Sub, useNav, when, whenAt } from "./parts";

type Pc = DeviceList["pcs"][number];
type Phone = DeviceList["phones"][number];
type Request = PasswordSyncStatus["requests"][number];

const lower = (w: string) => (w === "Today" || w === "Yesterday" ? w.toLowerCase() : w);

export function DevicesSettings({ workspace }: { workspace: WorkspaceInfo }) {
  const nav = useNav();
  const [list, setList] = useState<DeviceList | null>(null);
  const [sync, setSync] = useState<PasswordSyncStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const loadList = () => void api.devices.list(workspace.id).then(setList, (e) => setError(errorText(e)));
  const loadSync = () => void api.browser.passwordSync(workspace.id).then(setSync, () => {});
  useEffect(() => {
    loadList();
    loadSync();
    const again = () => (loadList(), loadSync());
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [workspace.id]);
  // While a PC asks to be let in (this one or another), look again every few seconds; else now and then,
  // so one that asks shows by itself.
  const pairing = !!sync && !sync.elsewhere && (!!sync.requests.length || !!sync.join);
  useEffect(() => {
    if (!sync || sync.elsewhere) return;
    const t = setInterval(loadSync, pairing ? 5000 : 30_000);
    return () => clearInterval(t);
  }, [!sync || !!sync.elsewhere, pairing, workspace.id]);
  const act = (work: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setError(null);
    setSaid(null);
    void work()
      .then(
        (r) => {
          const bad = (r as { ok?: boolean; err?: string } | undefined)?.ok === false;
          if (bad) return setError((r as { err?: string }).err ?? "That didn’t work.");
          if (done) setSaid(done);
          nav.open(null);
        },
        (e) => setError(errorText(e)),
      )
      .finally(() => {
        setBusy(false);
        loadList();
        loadSync();
      });
  };
  useEffect(() => setError(null), [nav.sub]);
  const pc = nav.sub?.startsWith("pc:") ? list?.pcs.find((x) => x.slug === nav.sub!.slice(3)) : undefined;
  const phone = nav.sub?.startsWith("phone:") ? list?.phones.find((x) => x.id === nav.sub!.slice(6)) : undefined;
  return (
    <>
      {error && <div className="s-detail" role="alert">{error}</div>}
      <div className="s-detail s-said" role="status">{said ?? ""}</div>
      {pc ? (
        <PcPage pc={pc} busy={busy} remove={() => act(() => api.devices.removePc(workspace.id, pc.slug), `${pc.name} is removed.`)} />
      ) : phone ? (
        <PhonePage phone={phone} busy={busy} remove={() => act(() => api.devices.removePhone(workspace.id, phone.id), `${phone.name} is removed.`)} />
      ) : (
        list && <Front workspace={workspace} list={list} sync={sync} setSync={(s) => (setSync(s), loadList())} busy={busy} act={act} />
      )}
    </>
  );
}

function Front({ workspace, list, sync, setSync, busy, act }: { workspace: WorkspaceInfo; list: DeviceList; sync: PasswordSyncStatus | null; setSync: (s: PasswordSyncStatus) => void; busy: boolean; act: (work: () => Promise<unknown>, done?: string) => void }) {
  const nav = useNav();
  const [phonePage, setPhonePage] = useState<string | null>(null);
  useEffect(() => void api.app.info().then((i) => setPhonePage(i.phonePage), () => {}), []);
  const [sheet, setSheet] = useState<"join" | "phrase-new" | "phrase-use" | { request: string } | null>(null);
  if (list.elsewhere || sync?.elsewhere) return <div className="s-detail" role="note">{`${workspace.name}’s PCs and phones are in its own window: open that one to see them.`}</div>;
  if (list.removed)
    return (
      <Group title={`This ${pcWord()} was removed`} note={`Your chats on this ${pcWord()} are still here. If you didn’t remove it, sync again and look at the list.`}>
        <Row label={list.removed.by ? `Removed on ${list.removed.by}` : "Removed on another PC"} detail={`${list.removed.at ? `${whenAt(list.removed.at)}. ` : ""}It no longer syncs, and has none of your passwords and keys.`}>
          <Button disabled={busy} onClick={() => act(() => api.devices.rejoin(workspace.id), "Syncing again.")}>Sync again</Button>
        </Row>
      </Group>
    );
  const requests = sync?.joined && !sync.tampered ? sync.requests : [];
  const request = typeof sheet === "object" && sheet ? requests.find((r) => r.pcId === sheet.request) : undefined;
  const clock = sync?.clockOff ? Math.round(Math.abs(sync.clockOff) / 60_000) : 0;
  return (
    <>
      {sync?.tampered && (
        <Group title="Passwords and keys aren’t syncing" note={`Only if you reset passwords on another PC yourself: reset them here too, in Passwords & keys, and let this ${pcWord()} in from that one.`}>
          <Row label={<span className="s-wrap">Someone changed this workspace’s password keys on GitHub</span>} detail={`Not one of your PCs. This ${pcWord()} ignores it and keeps its own.`}>
            <Button disabled={busy} onClick={() => act(() => api.browser.passwordRepublish(workspace.id))}>Put them back</Button>
          </Row>
        </Group>
      )}
      {requests.length > 0 && (
        <Group title="Asking to be let in" note={requests.length > 1 ? "Several are asking. Let in only the one in front of you." : undefined}>
          {requests.map((r) => (
            <LinkRow key={r.pcId} icon={<Icon name="monitor" />} label={r.name} detail={r.answeredElsewhere ? "Another of your PCs is answering it." : "Wants your chats, passwords and keys."} onClick={() => setSheet({ request: r.pcId })} />
          ))}
        </Group>
      )}
      {sync && !sync.joined && !sync.tampered && (
        <Group title={`This ${pcWord()} doesn’t have your passwords and keys yet`} note={sync.waiting ? `${sync.waiting} saved here join${sync.waiting === 1 ? "s" : ""} the others once it’s let in.` : undefined}>
          <LinkRow label={`Let this ${pcWord()} in`} detail={`From ${sync.pcs.length ? sync.pcs.join(" or ") : "a PC that has them"}, with four words.`} onClick={() => setSheet("join")} />
          {sync.recovery && <LinkRow label="Use your recovery phrase" detail="When none of your other PCs is on." onClick={() => setSheet("phrase-use")} />}
        </Group>
      )}
      {clock > 0 && <div className="s-detail" role="alert">{`This ${pcWord()}’s clock is ${clock} minute${clock === 1 ? "" : "s"} off, so PCs can’t let each other in. Set it right in ${isMac() ? "System Settings" : "Windows’ settings"}.`}</div>}
      <Group title={isMac() ? "Computers" : "PCs"} note="To add one, install Pigeon there and sign in to GitHub. It asks here.">
        {list.pcs.map((x) => (
          <LinkRow key={x.slug} icon={<Icon name="monitor" />} label={x.name} detail={x.person ?? undefined} value={x.here ? `This ${pcWord()}` : x.lastSeenAt ? `Seen ${lower(when(x.lastSeenAt))}` : "Not seen yet"} onClick={() => nav.open(`pc:${x.slug}`)} />
        ))}
        {!list.pcs.length && <Row label={<span className="s-none">None yet</span>} detail="They show here once sync has run." />}
      </Group>
      <Group title="Phones" note="To add one, open Pigeon on the phone and sign in. It asks here.">
        {[...list.phones].sort((a, b) => Number(b.online) - Number(a.online) || b.allowedAt.localeCompare(a.allowedAt)).map((x) => (
          <LinkRow key={x.id} icon={<Icon name="smartphone" />} label={x.name} value={x.online ? "On now" : `Added ${lower(when(x.allowedAt))}`} onClick={() => nav.open(`phone:${x.id}`)} />
        ))}
        {!list.phones.length && <Row label={<span className="s-none">None yet</span>}>{phonePage && <Button onClick={() => void api.app.getPhoneApp()}>Get the phone app</Button>}</Row>}
      </Group>
      {sync?.joined && !sync.tampered && (
        <Group title="If you lose every PC" note={sync.offline ? "GitHub can’t be reached just now: the next sync tries again." : undefined}>
          <LinkRow
            label="Recovery phrase"
            detail={sync.recovery && sync.recoveryOk === false ? "The one on GitHub wasn’t made by your PCs, so it lets nobody in. Make a new one." : "12 words that let a new PC in."}
            value={sync.recovery ? `Set ${lower(when(sync.recovery))}` : "Set up"}
            onClick={() => setSheet("phrase-new")}
          />
        </Group>
      )}
      {request && <LetIn workspace={workspace} r={request} close={(s) => (setSheet(null), s && setSync(s))} update={setSync} />}
      {sheet === "join" && sync && !sync.joined && <Join workspace={workspace} status={sync} update={setSync} phrase={sync.recovery ? () => setSheet("phrase-use") : undefined} close={() => setSheet(null)} />}
      {sheet === "phrase-new" && <NewPhrase workspace={workspace} again={!!sync?.recovery} close={(s) => (setSheet(null), s && setSync(s))} />}
      {sheet === "phrase-use" && <UsePhrase workspace={workspace} close={(s) => (setSheet(null), s && setSync(s))} />}
    </>
  );
}

function PcPage({ pc, busy, remove }: { pc: Pc; busy: boolean; remove: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <Sub title={pc.name}>
      <Group>
        {pc.person && <Row label="Whose"><span className="s-value">{pc.person}</span></Row>}
        <Row label="Added"><span className="s-value">{pc.added ? longDay(pc.added) : "Not known"}</span></Row>
        <Row label="Last seen"><span className="s-value">{pc.here ? "Now" : pc.lastSeenAt ? whenAt(pc.lastSeenAt) : "Not yet"}</span></Row>
        <Row label="Has your passwords and keys"><span className="s-value">{pc.passwords ? "Yes" : "No"}</span></Row>
      </Group>
      {pc.here ? (
        <div className="s-detail">{`This is the ${pcWord()} you’re on. To take it off, use another one.`}</div>
      ) : (
        <Group note="It stops syncing and forgets your passwords and keys the next time it’s online. Its own copy of your chats stays on it.">
          <LinkRow danger label="Remove this PC" disabled={busy} onClick={() => setAsking(true)} />
        </Group>
      )}
      {asking && (
        <ConfirmSheet
          c={{ title: `Remove ${pc.name}?`, why: "It stops syncing and forgets your passwords and keys the next time it’s online.", box: "Lost or stolen? Also sign it out on GitHub, and change the passwords that matter: only that keeps someone who has it out.", confirm: "Remove", keep: "Keep it", danger: true }}
          close={(yes) => (setAsking(false), yes && remove())}
        />
      )}
    </Sub>
  );
}

function PhonePage({ phone, busy, remove }: { phone: Phone; busy: boolean; remove: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <Sub title={phone.name}>
      <Group>
        <Row label="Added"><span className="s-value">{longDay(phone.allowedAt)}</span></Row>
        <Row label="Now"><span className="s-value">{phone.online ? "On" : "Not connected"}</span></Row>
      </Group>
      <Group note="It can’t open your chats any more. To use it again, let it in like a new one.">
        <LinkRow danger label="Remove this phone" disabled={busy} onClick={() => setAsking(true)} />
      </Group>
      {asking && <ConfirmSheet c={{ title: `Remove ${phone.name}?`, why: "It can’t open your chats any more, and gets no more notifications.", confirm: "Remove", keep: "Keep it", danger: true }} close={(yes) => (setAsking(false), yes && remove())} />}
    </Sub>
  );
}

/** The four words both show; dots until they are known. */
const Words = ({ code }: { code: string | null }) => (
  <ul className="s-words s-words-four" aria-label={code ? `The words: ${code}` : "The words aren’t there yet"}>
    {(code ? code.split(/\s+/) : ["···", "···", "···", "···"]).map((w, i) => (
      <li key={i}>{w}</li>
    ))}
  </ul>
);

function useWork() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = <T,>(work: () => Promise<T>, done: (r: T) => void) => {
    setBusy(true);
    setError(null);
    void work().then(done, (e) => setError(errorText(e))).finally(() => setBusy(false));
  };
  return { busy, error, run };
}

/** Another PC asks (I3). This one answers only when you say: each answer is a chance at the words for
 *  whoever made the request, so none is given away without you. */
function LetIn({ workspace, r, close, update }: { workspace: WorkspaceInfo; r: Request; close: (s?: PasswordSyncStatus) => void; update: (s: PasswordSyncStatus) => void }) {
  const { busy, error, run } = useWork();
  const [shown, setShown] = useState(false);
  const fresh = !r.answered && !r.answeredElsewhere;
  return (
    <Dialog
      title={`Let ${r.name} in?`}
      busy={busy}
      close={() => close()}
      buttons={
        <>
          <Button type="button" disabled={busy} onClick={() => run(() => api.browser.passwordDecline(workspace.id, r.pcId), (s) => close(s))}>Not me</Button>
          {fresh ? (
            <Button type="button" kind="primary" data-first disabled={busy} onClick={() => (setShown(true), run(() => api.browser.passwordAnswer(workspace.id, r.pcId), update))}>Show the words</Button>
          ) : (
            !r.answeredElsewhere && <Button type="button" kind="primary" disabled={busy || !r.code} onClick={() => r.code && run(() => api.browser.passwordApprove(workspace.id, r.pcId, r.code!), (s) => close(s))}>They match</Button>
          )}
        </>
      }
    >
      <p className="s-detail">
        {r.answeredElsewhere
          ? "Another of your PCs is answering it. Finish there, or send it away here if it isn’t yours."
          : fresh
            ? shown
              ? `${r.name} asked again. Show the words only if it’s yours and in front of you.`
              : `Only if ${r.name} is yours and in front of you. Both then show four words.`
            : `${r.name} must show these same four words. It then gets your chats, passwords and keys.`}
      </p>
      {!r.answeredElsewhere && !fresh && <Words code={r.code} />}
      <p className="s-detail" role="status">{!fresh && !r.answeredElsewhere && !r.code ? `Waiting for ${r.name}…` : ""}</p>
      {error && <p className="s-detail" role="alert">{error}</p>}
    </Dialog>
  );
}

/** This PC asks to be let in (I4): the words, once another PC answers. */
function Join({ workspace, status, update, phrase, close }: { workspace: WorkspaceInfo; status: PasswordSyncStatus; update: (s: PasswordSyncStatus) => void; phrase?: () => void; close: () => void }) {
  const { busy, error, run } = useWork();
  const [now, setNow] = useState(Date.now());
  const join = status.join ?? null;
  const ask = () => run(() => api.browser.passwordJoin(workspace.id), update);
  useEffect(() => {
    ask();
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [workspace.id]);
  // An old request is made again, with new words; the other PC answers that one.
  const expired = !!join && now > join.expires;
  useEffect(() => {
    if (expired) ask();
  }, [expired]);
  const there = join?.answeredBy ?? (status.pcs.length ? status.pcs.join(" or ") : "another PC");
  return (
    <Dialog
      title={`Let this ${pcWord()} in from ${there}`}
      close={close}
      buttons={
        <>
          <Button type="button" onClick={close}>Close</Button>
          {phrase && !join?.code && <Button type="button" onClick={phrase}>Use recovery phrase</Button>}
          {join?.code && !join.confirmed && <Button type="button" kind="primary" disabled={busy} onClick={() => run(() => api.browser.passwordJoinConfirm(workspace.id, join.code!), update)}>They match</Button>}
        </>
      }
    >
      <p className="s-detail">
        {join?.declined
          ? `${there} said no. Ask again only if that was a mistake.`
          : !join?.code
            ? `On ${there}, open Settings, then PCs & phones. It’s asking there.`
            : join.confirmed
              ? `Now choose They match on ${there}. Your passwords and keys arrive a few seconds after.`
              : `${there} must show these same four words. If it doesn’t, close this: someone else may be asking.`}
      </p>
      <Words code={join?.code ?? null} />
      <p className="s-detail" role="status">{!join?.code ? `Waiting for ${there}…` : join.confirmed ? "Waiting for the yes there…" : ""}</p>
      {error && <p className="s-detail" role="alert">{error}</p>}
    </Dialog>
  );
}

/** The phrase, shown once (I5): kept only once you say you've written it down. */
function NewPhrase({ workspace, again, close }: { workspace: WorkspaceInfo; again: boolean; close: (s?: PasswordSyncStatus) => void }) {
  const { busy, error, run } = useWork();
  const [words, setWords] = useState<string[] | null>(null);
  const make = () => run(() => api.browser.passwordRecoveryNew(workspace.id), setWords);
  useEffect(() => {
    if (!again) make();
  }, []);
  const later = () => (words ? void api.browser.passwordRecoveryCancel(workspace.id).then(() => close(), () => close()) : close());
  if (again && !words)
    return (
      <Dialog title="Make a new recovery phrase?" busy={busy} close={() => close()} buttons={<><Button type="button" data-first onClick={() => close()}>Keep the one you have</Button><Button type="button" kind="primary" disabled={busy} onClick={make}>Make a new one</Button></>}>
        <p className="s-detail">The old words stop working once you’ve written the new ones down. They can’t be shown again.</p>
        {error && <p className="s-detail" role="alert">{error}</p>}
      </Dialog>
    );
  return (
    <Dialog
      title="Write these 12 words down"
      busy={busy}
      close={later}
      buttons={
        <>
          <Button type="button" onClick={later}>Later</Button>
          <Button type="button" kind="primary" disabled={!words || busy} onClick={() => run(() => api.browser.passwordRecoveryConfirm(workspace.id), (s) => close(s))}>I’ve written them down</Button>
        </>
      }
    >
      <p className="s-detail">They let a new PC in when none of yours is on. Anyone who has them can get in too, so keep them somewhere safe, not on a PC. They’re shown once.</p>
      {words && (
        <ol className="s-words selectable" aria-label="Recovery phrase">
          {words.map((w, i) => (
            <li key={i}>
              <span className="n">{i + 1}</span>
              <span>{w}</span>
            </li>
          ))}
        </ol>
      )}
      {error && <p className="s-detail" role="alert">{error}</p>}
    </Dialog>
  );
}

function UsePhrase({ workspace, close }: { workspace: WorkspaceInfo; close: (s?: PasswordSyncStatus) => void }) {
  const { busy, error, run } = useWork();
  const [words, setWords] = useState<string[]>(Array(12).fill(""));
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const set = (i: number, text: string) => {
    const parts = text.trim().toLowerCase().replace(/[0-9.,;:()\-_]+/g, " ").split(/\s+/).filter(Boolean);
    const next = [...words];
    if (parts.length > 1) {
      // A paste of the whole phrase fills every box (from the first, whichever box it went into).
      const from = parts.length >= 12 ? 0 : i;
      parts.slice(0, 12 - from).forEach((w, k) => (next[from + k] = w));
      boxes.current[Math.min(11, from + parts.length)]?.focus();
    } else next[i] = text.trim().toLowerCase();
    setWords(next);
  };
  const ready = words.every(Boolean);
  return (
    <Dialog
      title="Your 12 words, in order"
      busy={busy}
      close={() => close()}
      onSubmit={() => ready && run(() => api.browser.passwordRecoveryUse(workspace.id, words.join(" ")), (s) => close(s))}
      buttons={
        <>
          <Button type="button" disabled={busy} onClick={() => close()}>Cancel</Button>
          <Button type="submit" kind="primary" disabled={!ready || busy}>Let this {pcWord()} in</Button>
        </>
      }
    >
      <ol className="s-words s-words-input">
        {words.map((w, i) => (
          <li key={i}>
            <span className="n">{i + 1}</span>
            <input ref={(el) => void (boxes.current[i] = el)} aria-label={`Word ${i + 1}`} value={w} autoComplete="off" spellCheck={false} onChange={(e) => set(i, e.target.value)} />
          </li>
        ))}
      </ol>
      <p className="s-detail">Type them, or paste them all at once. Five wrong tries in a row pause this for an hour.</p>
      {error && <p className="s-detail" role="alert">{error}</p>}
    </Dialog>
  );
}
