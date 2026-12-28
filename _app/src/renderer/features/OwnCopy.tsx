// "Its own copy" in a chat (Figma: "Codex (for review)" W1, W2): the bar above the message box
// once it has changes (Discard, Review changes, Merge into main), the card when main changed the
// same lines, the review of every file it changed, and the quiet line once it was merged.

import { useEffect, useState, type ReactNode } from "react";
import type { ChatStatus, OwnCopyState } from "../../shared/types";
import { Icon } from "../components/Icon";
import { OverAll } from "../components/OverAll";
import { Button } from "../components/controls";
import { api } from "../lib/api";
import { plural, SEP, time24 } from "../lib/format";
import { useStore } from "../lib/store";
import { slots } from "../lib/slots";

const BUSY: ChatStatus["state"][] = ["starting", "thinking", "running-tool", "writing", "waiting-approval"];

/** The chat's copy, read again when it changes and after each turn. */
export function useOwnCopy(id: string, status: ChatStatus | null): [OwnCopyState | null, () => void] {
  const [copy, setCopy] = useState<OwnCopyState | null>(null);
  const [n, setN] = useState(0);
  const busy = !!status && BUSY.includes(status.state);
  useEffect(() => {
    let live = true;
    if (id && !busy) void api.copy.get(id).then((c) => live && setCopy(c));
    return () => {
      live = false;
    };
  }, [id, busy, n]);
  useEffect(() => {
    setCopy(null);
    return api.on("copy-changed", (changed) => changed === id && setN((x) => x + 1));
  }, [id]);
  return [copy, () => setN((x) => x + 1)];
}

/** "Merged into main · 3 files · own copy removed · 15:02", where it happened in the chat. */
export function copyMark(copy: OwnCopyState | null): { key: string; at: string; node: ReactNode } | null {
  if (!copy?.endedAt || copy.state === "open") return null;
  const words =
    copy.state === "merged"
      ? [`Merged into ${copy.base}`, copy.fileCount != null ? plural(copy.fileCount, "file") : null, "own copy removed", time24(copy.endedAt)]
      : ["Own copy discarded", `nothing reached ${copy.base}`, `its work is kept on ${copy.branch}`, time24(copy.endedAt)];
  return {
    key: `copy-${copy.state}`,
    at: copy.endedAt,
    node: (
      <div className="copy-line" role="note">
        <Icon name={copy.state === "merged" ? "circle-check" : "x"} size={14} />
        <span>{words.filter(Boolean).join(SEP)}</span>
      </div>
    ),
  };
}

export function OwnCopyBar({ id, copy, status, modelLabel, model, onChanged }: { id: string; copy: OwnCopyState | null; status: ChatStatus | null; modelLabel: string; model: string | null; onChanged: () => void }) {
  const toast = useStore((s) => s.toast);
  const [doing, setDoing] = useState<"merge" | null>(null);
  const [clash, setClash] = useState<{ files: string[]; text: string } | null>(null);
  const [review, setReview] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  // On the phone a tap can land by mistake: Merge asks once more there.
  const [confirmMerge, setConfirmMerge] = useState(false);
  // The phone app (any phone) fills this slot; the desktop never does.
  const onPhone = !!slots.chatHeader;
  useEffect(() => {
    if (!confirmMerge) return;
    const t = window.setTimeout(() => setConfirmMerge(false), 5000);
    return () => window.clearTimeout(t);
  }, [confirmMerge]);
  useEffect(() => {
    setClash(null);
    setReview(false);
    setDiscarding(false);
  }, [id]);
  const busy = !!status && BUSY.includes(status.state);
  if (!copy || copy.state !== "open" || discarding || busy) return null;
  const files = copy.files ?? [];
  if (!files.length && !clash) return null;
  const added = files.reduce((a, f) => a + f.added, 0);
  const removed = files.reduce((a, f) => a + f.removed, 0);

  const merge = async () => {
    setDoing("merge");
    const r = await api.copy.merge(id).catch((e: Error) => ({ ok: false as const, err: e.message, conflicts: undefined }));
    setDoing(null);
    if (r.ok) {
      setClash(null);
      toast({ text: `Merged into ${copy.base}`, icon: "check" });
    } else if (r.conflicts) setClash({ files: r.conflicts, text: r.err ?? "" });
    else toast({ text: r.err ?? "Couldn't merge", icon: "alert", durationMs: 8000 });
    onChanged();
  };
  // Discard asks nothing: Undo for 10 seconds, then the copy is removed.
  const discard = () => {
    setDiscarding(true);
    toast({
      text: "Own copy discarded. Its work stays on its branch.",
      icon: "check",
      actionLabel: "Undo",
      durationMs: 10_000,
      onAction: () => setDiscarding(false),
      onExpire: () =>
        void api.copy.discard(id).then((r) => {
          if (!r.ok) {
            setDiscarding(false);
            toast({ text: r.err ?? "Couldn't discard its own copy", icon: "alert" });
          }
          onChanged();
        }),
    });
  };
  // The clash goes to the chat's model, to sort out in its own copy; then Merge is offered again.
  const askToSort = () => {
    const list = clash?.files.length ? clash.files.join(", ") : "some files";
    setClash(null);
    void api.chat.send(
      id,
      `Merging into ${copy.base} stopped: ${list} changed on ${copy.base} too. In your own copy, merge ${copy.base} in (git merge ${copy.base}), resolve the conflicts keeping both sides' intent, run the tests, and commit. Don't touch ${copy.base} itself.`,
      model ? { model } : {},
    );
  };

  return (
    <>
      {clash ? (
        <div className="copy-clash" role="alert">
          <Icon name="triangle-alert" />
          <div className="text">
            <span className="title">{`Can't merge by itself: ${clash.files.length ? clash.files.join(", ") : "some files"} changed on ${copy.base} too`}</span>
            <span className="sub">{`Nothing has been merged. ${copy.base.charAt(0).toUpperCase()}${copy.base.slice(1)} is as it was.`}</span>
          </div>
          <Button kind="plain" onClick={() => setClash(null)}>
            Not now
          </Button>
          <Button kind="primary" onClick={askToSort}>
            {`Ask ${modelLabel} to sort it out`}
          </Button>
        </div>
      ) : (
        <div className="banner accent copy-bar">
          <Icon name="git-branch" />
          <div className="text">
            <span className="title">{`${plural(files.length, "file")} changed in its own copy`}</span>
            <span className="sub">
              <span className="plus">+{added}</span> <span className="minus">−{removed}</span>
              {copy.mergesCleanly === true ? `${SEP}merges cleanly` : copy.mergesCleanly === false ? `${SEP}${copy.base} changed the same lines` : ""}
            </span>
          </div>
          <Button kind="plain" onClick={discard}>
            Discard
          </Button>
          <Button kind="secondary" onClick={() => setReview(true)}>
            Review changes
          </Button>
          <Button kind="primary" disabled={doing === "merge"} onClick={() => (onPhone && !confirmMerge ? setConfirmMerge(true) : (setConfirmMerge(false), void merge()))}>
            {doing === "merge" ? "Merging…" : confirmMerge ? `Tap again to merge into ${copy.base}` : `Merge into ${copy.base}`}
          </Button>
        </div>
      )}
      {review && <ReviewSheet id={id} copy={copy} model={model} onClose={() => setReview(false)} />}
    </>
  );
}

/** Every file it changed, its diff underneath when opened; what you type goes back to the chat. */
function ReviewSheet({ id, copy, model, onClose }: { id: string; copy: OwnCopyState; model: string | null; onClose: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [diffs, setDiffs] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  const toggle = (file: string) => {
    setOpen(open === file ? null : file);
    if (diffs[file] == null) void api.copy.diff(id, file).then((d) => setDiffs((x) => ({ ...x, [file]: d })));
  };
  const send = () => {
    if (!note.trim()) return;
    void api.chat.send(id, note.trim(), model ? { model } : {});
    onClose();
  };
  return (
    <OverAll>
      <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className="sheet copy-review" role="dialog" aria-modal="true" aria-label="Review changes">
          <div className="sheet-head">
            <div className="title">Review changes</div>
            <div className="sub">{`${plural((copy.files ?? []).length, "file")} on ${copy.branch}, not in ${copy.base} yet`}</div>
          </div>
          <div className="copy-files scroll">
            {(copy.files ?? []).map((f) => (
              <div key={f.file} className="copy-file">
                <button type="button" className="copy-file-row" aria-expanded={open === f.file} onClick={() => toggle(f.file)}>
                  <Icon name="file-code" size={16} />
                  <span className="name ellipsis">{f.file}</span>
                  {f.binary ? <span className="minus">binary</span> : <><span className="plus">+{f.added}</span><span className="minus">−{f.removed}</span></>}
                  <Icon name={open === f.file ? "chevron-down" : "chevron-right"} size={12} />
                </button>
                {open === f.file && <DiffText text={diffs[f.file]} />}
              </div>
            ))}
          </div>
          <textarea className="copy-note" placeholder="Anything to change? It goes to the chat as a message." value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
          <div className="sheet-actions">
            <Button kind="plain" onClick={onClose}>
              Close
            </Button>
            <Button kind="primary" disabled={!note.trim()} onClick={send}>
              Send to the chat
            </Button>
          </div>
        </div>
      </div>
    </OverAll>
  );
}

function DiffText({ text }: { text: string | undefined }) {
  if (text == null) return <div className="diff-more">Loading…</div>;
  const lines = text.split(/\r?\n/).filter((l) => !/^(diff --git|index |--- |\+\+\+ |new file mode|deleted file mode|\\ No newline)/.test(l));
  const shown = lines.slice(0, 600);
  return (
    <div className="diff-body">
      {shown.map((l, i) => {
        const kind = l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : l.startsWith("@@") ? "hunk" : "";
        return (
          <div key={i} className={`diff-line ${kind}`}>
            <span className="sign">{kind === "add" ? "+" : kind === "del" ? "−" : ""}</span>
            {kind === "hunk" ? l : l.slice(1)}
          </div>
        );
      })}
      {lines.length > shown.length && <div className="diff-more">{`${lines.length - shown.length} more lines`}</div>}
    </div>
  );
}
