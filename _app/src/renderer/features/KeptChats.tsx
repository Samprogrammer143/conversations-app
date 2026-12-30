// Chats brought in with "Keep on this PC for now", and sending them to GitHub (Settings > Sync & folders).

import { useEffect, useRef, useState } from "react";
import type { KeptChats } from "../../shared/chat-import";
import type { WorkspaceInfo } from "../../shared/types";
import { addSizes, uploadBytes } from "../../shared/upload-size";
import { Button } from "../components/controls";
import { api } from "../lib/api";
import { plural } from "../lib/format";
import { pcWord } from "../lib/platform";
import { Group } from "./settings/parts";
import { about, couldLeaveOut } from "./useChatSelection";

export function KeptChatsRow({ workspace }: { workspace: WorkspaceInfo }) {
  const [kept, setKept] = useState<KeptChats | null>(null);
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState("");
  const button = useRef<HTMLDivElement>(null);
  const read = () => api.workspace.keptChats(workspace.id).catch(() => null);
  useEffect(() => {
    let current = true;
    setDone("");
    void read().then((k) => current && setKept(k));
    return () => {
      current = false;
    };
  }, [workspace.id]);
  const count = kept?.projects.reduce((n, p) => n + p.chats, 0) ?? 0;
  if (!count && !done) return null;
  return (
    <>
      <Group title={`Kept on this ${pcWord()} for now`}>
        <div className="s-row" ref={button}>
          <div className="s-text">
            <div className="s-label">{count ? plural(count, "imported chat") : "None left"}</div>
            <div className="s-detail" role="status">{done || `Not on GitHub, and not on your other ${pcWord()}s.`}</div>
          </div>
          {!!count && (
            <Button
              onClick={() => {
                // (Read again: the settings above may have changed what goes up.)
                void read().then((k) => (setKept(k), setOpen(!!k?.projects.length)));
              }}
            >
              Sync to GitHub…
            </Button>
          )}
        </div>
      </Group>
      {open && kept && (
        <KeptChatsSheet
          kept={kept}
          workspace={workspace}
          close={(sent) => {
            setOpen(false);
            if (sent) {
              setDone(`${plural(sent.chats, "chat")} going up in the background.`);
              setKept({ ...kept, projects: kept.projects.filter((p) => !sent.folders.includes(p.folder)) });
            }
            requestAnimationFrame(() => button.current?.querySelector("button")?.focus());
          }}
        />
      )}
    </>
  );
}

function KeptChatsSheet({ kept, workspace, close }: { kept: KeptChats; workspace: WorkspaceInfo; close: (sent?: { chats: number; folders: string[] }) => void }) {
  const [left, setLeft] = useState(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const chosen = kept.projects.filter((p) => !left.has(p.folder));
  const chats = chosen.reduce((n, p) => n + p.chats, 0);
  const size = addSizes(chosen.map((p) => p.size));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy]);
  const run = async () => {
    setBusy(true);
    setFailed(null);
    const folders = chosen.map((p) => p.folder);
    const r = await api.workspace.syncKept(workspace.id, folders).catch(() => ({ ok: false, err: "They couldn’t be sent. Try again.", chats: 0 }));
    setBusy(false);
    if (r.ok) close({ chats: r.chats ?? 0, folders });
    else setFailed(r.err ?? "They couldn’t be sent. Try again.");
  };
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
      <div className="s-dialog" role="dialog" aria-modal="true" aria-labelledby="kept-chats-title">
        <h2 id="kept-chats-title">Sync these chats to GitHub</h2>
        <p className="s-detail">{`They go up to ${workspace.name}’s private repository, and to your other ${pcWord()}s.`}</p>
        <ul className="ws-projects" aria-label="Projects to sync">
          {kept.projects.map((p) => (
            <li key={p.folder}>
              <label title={p.folder}>
                <input type="checkbox" checked={!left.has(p.folder)} disabled={busy} onChange={(e) => setLeft((l) => { const n = new Set(l); if (e.target.checked) n.delete(p.folder); else n.add(p.folder); return n; })} />
                <span className="ellipsis">{p.folder.split(/[\\/]/).filter(Boolean).pop() ?? p.folder}</span>
                <span className="s-detail">{`${plural(p.chats, "chat")} · ${about(uploadBytes(p.size, kept.leaveOut))}`}</span>
              </label>
            </li>
          ))}
        </ul>
        {!!chats && <p className="s-detail s-dialog-note">{`${about(uploadBytes(size, kept.leaveOut)).replace("a", "A")} to upload. ${couldLeaveOut(size, kept.leaveOut)}`}</p>}
        {failed && <p className="s-detail" role="alert">{failed}</p>}
        <div className="s-actions-row">
          <Button kind="plain" disabled={busy} onClick={() => close()}>Cancel</Button>
          <Button kind="primary" autoFocus disabled={busy || !chats} onClick={() => void run()}>{chats ? `Sync ${plural(chats, "chat")}` : "Choose what to sync"}</Button>
        </div>
      </div>
    </div>
  );
}
