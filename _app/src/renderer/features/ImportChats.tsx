// Bringing in earlier chats, from Settings > Chats and from the + menu beside Projects.

import { useEffect, useState } from "react";
import type { ChatSource } from "../../shared/api";
import type { WorkspaceInfo } from "../../shared/types";
import { Button, Toggle } from "../components/controls";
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

/**
 * Bring over earlier chats (Settings > Chats), after setting up: the same choice adding a
 * workspace offers (Figma W2), for this workspace. Nothing is chosen until you choose it.
 */
export function ImportChatsSheet({ workspace, close }: { workspace: WorkspaceInfo; close: (done?: string) => void }) {
  const [plan, setPlan] = useState<{ id: string; name: string; claude: ChatSource | null; codex: ChatSource | null } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [useClaude, setUseClaude] = useState(false);
  const [useCodex, setUseCodex] = useState(false);
  const [left, setLeft] = useState<Set<string>>(new Set());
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
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy]);
  const projects = (() => {
    const by = new Map<string, number>();
    for (const [on, src] of [[useClaude, plan?.claude], [useCodex, plan?.codex]] as const) if (on && src) for (const x of src.projects) by.set(x.folder, (by.get(x.folder) ?? 0) + x.chats);
    return [...by].map(([folder, chats]) => ({ folder, chats })).sort((a, b) => b.chats - a.chats);
  })();
  const count = projects.filter((x) => !left.has(x.folder)).reduce((n, x) => n + x.chats, 0);
  const run = () => {
    if (!plan || !count) return;
    setBusy(true);
    setFailed(null);
    const folders = left.size ? projects.filter((x) => !left.has(x.folder)).map((x) => x.folder) : null;
    void api.workspace
      .importChats(plan.id, { claude: useClaude, codex: useCodex, folders })
      .then((r) => {
        if (!r.ok) return setFailed(r.err ?? "They couldn't be brought over.");
        const n = (r.claude ?? 0) + (r.codex ?? 0);
        close((n ? `${plural(n, "chat")} brought over. They go up to ${plan.name}'s repository in the background.` : "Nothing new to bring over.") + (r.skipped ? ` ${r.skipped} couldn't be read and ${r.skipped === 1 ? "was" : "were"} left out.` : ""));
      }, (e) => setFailed(errorText(e)))
      .finally(() => setBusy(false));
  };
  const source = (label: string, src: ChatSource | null, on: boolean, set: (v: boolean) => void) =>
    src && (
      <div className="s-dialog-option">
        <div className="s-text">
          <div className="s-label">{label}</div>
          <div className="s-detail">{`${plural(src.chats, "chat")} in ${plural(src.projects.length, "project")}`}</div>
        </div>
        <Toggle label={label} checked={on} disabled={busy} onChange={set} />
      </div>
    );
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
      <div className="s-dialog" role="dialog" aria-modal="true" aria-labelledby="import-chats-title">
        <h2 id="import-chats-title">{plan ? `Bring earlier chats into ${plan.name}` : "Bring over earlier chats"}</h2>
        {!plan && !failed && <p className="s-detail" role="status">Looking for chats on this {pcWord()}…</p>}
        {plan && !plan.claude && !plan.codex && <p className="s-detail">{`There are no other chats on this ${pcWord()} to bring over.`}</p>}
        {plan && (plan.claude || plan.codex) && (
          <>
            <p className="s-detail">{`Chats you've had on this ${pcWord()} in Claude Code or Codex, copied into this workspace. The originals stay where they are.`}</p>
            {source("From Claude Code", plan.claude, useClaude, setUseClaude)}
            {source("From Codex", plan.codex, useCodex, setUseCodex)}
            {projects.length > 0 && (
              <ul className="ws-projects" aria-label="Projects to bring over">
                {projects.map((x) => (
                  <li key={x.folder}>
                    <label>
                      <input type="checkbox" checked={!left.has(x.folder)} disabled={busy} onChange={(e) => setLeft((l) => { const n = new Set(l); if (e.target.checked) n.delete(x.folder); else n.add(x.folder); return n; })} />
                      <span>{x.folder.split(/[\\/]/).filter(Boolean).pop() ?? x.folder}</span>
                      <span className="s-detail">{plural(x.chats, "chat")}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <p className="s-detail s-dialog-note">{`Everything in them comes too: what you pasted, and what the tools printed. They go up to ${plan.name}'s repository.`}</p>
          </>
        )}
        {failed && <p className="s-detail" role="alert">{failed}</p>}
        <div className="s-actions-row">
          <Button kind="plain" disabled={busy} onClick={() => close()}>Cancel</Button>
          {plan && (plan.claude || plan.codex) && (
            <Button kind="primary" disabled={busy || !count} onClick={run}>
              {busy ? "Bringing them over…" : !useClaude && !useCodex ? "Choose what to bring" : `Import ${plural(count, "chat")}`}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
