// Bringing in earlier chats, from Settings > Chats and from the + menu beside Projects.

import { useEffect, useState } from "react";
import type { ImportPlan } from "../../shared/chat-import";
import { useChatSelection } from "./useChatSelection";
import type { WorkspaceInfo } from "../../shared/types";
import { Button, Toggle } from "../components/controls";
import { Picker } from "../components/Picker";
import { api } from "../lib/api";
import { plural } from "../lib/format";
import { pcWord } from "../lib/platform";
import { useStore } from "../lib/store";

const errorText = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, "");

/** The sheet in the main window (Projects, +, Bring in earlier chats…), for the workspace it's in. */
export function ImportEarlierChats() {
  const open = useStore((s) => s.importingChats);
  const workspace = useStore((s) => s.workspaces?.workspaces.find((w) => w.id === s.workspaces?.current));
  if (!open || !workspace) return null;
  return (
    <ImportChatsSheet
      workspace={workspace}
      close={(done) => {
        useStore.setState({ importingChats: false });
        if (done) useStore.getState().toast({ text: done, icon: "check" });
      }}
    />
  );
}

/** Up to GitHub now, or on this PC for now; with about how much there is to upload. */
export function UploadChoice({ upload, disabled }: { upload: ReturnType<typeof useChatSelection>["upload"]; disabled: boolean }) {
  return (
    <div className="s-dialog-option" data-upload-choice>
      <div className="s-text">
        <div className="s-label">After importing</div>
        <div className="s-detail" role="status">{upload.total}</div>
      </div>
      <span className="s-value">
        <Picker
          label="After importing"
          value={upload.keepHere ? "keep" : "sync"}
          disabled={disabled}
          options={[
            { value: "sync", label: "Sync to GitHub" },
            { value: "keep", label: `Keep on this ${pcWord()} for now` },
          ]}
          onChange={(v) => upload.setKeepHere(v === "keep")}
        />
      </span>
    </div>
  );
}

/**
 * Bring over earlier chats (Settings > Chats), after setting up: the same choice adding a
 * workspace offers (Figma W2), for this workspace. Nothing is chosen until you choose it.
 */
export function ImportChatsSheet({ workspace, close }: { workspace: WorkspaceInfo; close: (done?: string) => void }) {
  const [plan, setPlan] = useState<ImportPlan & { id: string; name: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const { upload, sources, projects, count, issues, selection, chosen, toggle, reset, left, setLeft } = useChatSelection(plan, workspace.id);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    void (async () => {
      const p = await api.workspace.importPlan(workspace.id);
      if (current) setPlan({ id: workspace.id, name: workspace.name, ...p });
    })().catch(() => current && setFailed("Earlier chats couldn't be looked for."));
    return () => {
      current = false;
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && !picking && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, picking]);
  async function pickFiles() {
    setPicking(true);
    setFailed(null);
    try {
      const result = await api.workspace.importPlan(workspace.id, true);
      if (result.previewId) {
        reset();
        setPlan({ id: workspace.id, name: workspace.name, ...result });
      }
    } catch (e) {
      setFailed(errorText(e));
    } finally {
      setPicking(false);
    }
  }
  const run = () => {
    if (!plan || !count) return;
    setBusy(true);
    setFailed(null);
    void api.workspace
      .importChats(plan.id, selection)
      .then((r) => {
        if (!r.ok) return setFailed(r.err ?? "They couldn't be brought over.");
        const n = (r.claude ?? 0) + (r.codex ?? 0) + (r.other ?? 0);
        const message = n ? `${plural(n, "chat")} brought over.${selection.keepHere ? ` They stay on this ${pcWord()} until you sync them from Settings > Sync & folders.` : plan.syncs ? " Syncing in the background." : ""}` : "Nothing new to bring over.";
        const missed = (r.skipped ?? 0) - (r.writeFailures ?? 0);
        close(message + (missed ? ` ${plural(missed, "chat")} changed or couldn’t be read. Scan again to retry.` : "")
          + (r.writeFailures ? ` ${plural(r.writeFailures, "chat")} couldn’t be saved. Check the workspace folder and disk space.` : ""));
      }, (e) => setFailed(errorText(e)))
      .finally(() => setBusy(false));
  };
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && !busy && !picking && close()}>
      <div className="s-dialog" role="dialog" aria-modal="true" aria-labelledby="import-chats-title">
        <h2 id="import-chats-title">{plan ? `Bring earlier chats into ${plan.name}` : "Bring over earlier chats"}</h2>
        {!plan && !failed && <p className="s-detail" role="status">Looking for chats on this {pcWord()}…</p>}
        {plan && (
          <>
            <p className="s-detail">{sources.length ? "Choose the tools and projects to copy from. Pigeon leaves the originals in place." : "No new chats found on this " + pcWord() + "."}</p>
            {sources.map((src) => (
              <div className="s-dialog-option" key={src.id}>
                <div className="s-text">
                  <div className="s-label">From {src.label}</div>
                  <div className="s-detail">{plural(src.chats, "chat")} in {plural(src.projects.length, "project")}</div>
                </div>
                <Toggle label={`From ${src.label}`} checked={chosen.includes(src.id)} disabled={busy || picking} onChange={(on) => toggle(src.id, on)} />
              </div>
            ))}
            <div className="s-dialog-option">
              <div className="s-text">
                <div className="s-label">Chat exports</div>
                <div className="s-detail">ChatGPT or Claude JSON, JSONL message lists, or Markdown from Windsurf, Warp, Cursor and Aider</div>
              </div>
              <Button kind="plain" disabled={busy || picking} onClick={() => void pickFiles()}>{picking ? "Reading…" : "Choose files…"}</Button>
            </div>
            {issues && <p role="status" className="s-detail">Some files or chats couldn’t be read from {issues}. Close the source app or check the export and try again.</p>}
            {projects.length > 0 && (
              <ul className="ws-projects" aria-label="Projects to bring over">
                {projects.map((x) => (
                  <li key={x.folder}>
                    <label title={x.folder}>
                      <input type="checkbox" checked={!left.has(x.key)} disabled={busy} onChange={(e) => setLeft((l) => { const n = new Set(l); if (e.target.checked) n.delete(x.key); else n.add(x.key); return n; })} />
                      <span className="ellipsis">{x.folder.split(/[\\/]/).filter(Boolean).pop() ?? x.folder}</span>
                      <span className="s-detail">{plural(x.chats, "chat")}{upload.of(x.key) && ` · ${upload.of(x.key)}`}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            {!!count && upload.choice && <UploadChoice upload={upload} disabled={busy} />}
            {!!count && <p className="s-detail s-dialog-note">
              {selection.others.length > 0 && "Other coding tools and exports bring messages as text. Attachments and tool logs are left out. "}
              {(selection.claude || selection.codex) && "Claude Code and Codex chats can include pasted content and tool output. "}
              {selection.keepHere && `They get a lock, and Claude Code no longer deletes old chats on this ${pcWord()}. `}
              {plan.syncs && !selection.keepHere && `These chats sync to ${plan.name}’s repository.`}
            </p>}
          </>
        )}
        {failed && <p className="s-detail" role="alert">{failed}</p>}
        <div className="s-actions-row">
          <Button kind="plain" disabled={busy || picking} onClick={() => close()}>Cancel</Button>
          {sources.length > 0 && (
            <Button kind="primary" disabled={busy || picking || !count} onClick={run}>
              {busy ? "Bringing them over…" : !chosen.length ? "Choose what to bring" : `Import ${plural(count, "chat")}`}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
