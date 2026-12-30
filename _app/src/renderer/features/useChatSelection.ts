import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { bytes } from "../lib/format";
import { addSizes, folderKey, uploadBytes, type LeaveOut, type UploadSize } from "../../shared/upload-size";
import { availableSources, importLabels, isOtherSource, type ImportPlan, type ImportSizes, type SourceId } from "../../shared/chat-import";

const NOTHING_OUT: LeaveOut = { images: false, logs: false };

/** "About 340 MB", in words that say how rough it is. */
export const about = (n: number) => `about ${bytes(Math.max(n, 1024))}`;

/** What Settings > Sync & folders could still leave out of these, when that's worth saying. */
export function couldLeaveOut(size: UploadSize, out: LeaveOut) {
  const all = uploadBytes(size, out);
  const save = [
    { what: "pictures", n: all - uploadBytes(size, { ...out, images: true }) },
    { what: "helper logs", n: all - uploadBytes(size, { ...out, logs: true }) },
  ].filter((x) => x.n > 20 * 1024 * 1024 && x.n > all / 10);
  return save.length ? `Settings > Sync & folders can leave out ${save.map((x) => `${x.what} (${about(x.n)})`).join(" and ")}.` : "";
}

export function useChatSelection(plan: ImportPlan | null, workspaceId?: string | null) {
  const [keepHere, setKeepHere] = useState(false);
  const [sizes, setSizes] = useState<ImportSizes | "failed" | null>(null);
  // Measured once the list is on screen: with many chats it takes a while.
  useEffect(() => {
    setSizes(null);
    if (!plan?.leaveOut || !workspaceId || !(plan.claude || plan.codex)) return;
    let current = true;
    api.workspace.importSizes(workspaceId).then((s) => current && setSizes(s ?? "failed"), () => current && setSizes("failed"));
    return () => {
      current = false;
    };
  }, [plan, workspaceId]);
  const [chosen, setChosen] = useState<SourceId[]>([]);
  const [left, setLeft] = useState(new Set<string>());
  const sources = availableSources(plan);
  // Match the importer's sameFolder comparison so a second spelling of
  // a chosen project can never appear unchecked and still be imported.
  const byFolder = new Map<string, { key: string; folder: string; chats: number }>();
  for (const source of sources) {
    if (!chosen.includes(source.id)) continue;
    for (const { folder, chats } of source.projects) {
      const key = folderKey(folder);
      const match = byFolder.get(key);
      if (match) match.chats += chats;
      else byFolder.set(key, { key, folder, chats });
    }
  }
  const projects = [...byFolder.values()].sort((a, b) => b.chats - a.chats);
  const selected = projects.filter((p) => !left.has(p.key));
  const count = selected.reduce((n, p) => n + p.chats, 0);
  const issues = Object.entries(plan?.issues ?? {}).map(([id, n]) => `${importLabels[id as SourceId]} (${n})`).join(", ");
  const out = plan?.leaveOut ?? NOTHING_OUT;
  const sizeOf = (key: string) => (!sizes || sizes === "failed" ? null : addSizes((["claude", "codex"] as const).flatMap((s) => (chosen.includes(s) && sizes[s][key]) || [])));
  const sized = selected.map((p) => sizeOf(p.key)).filter((s) => s !== null);
  const total = addSizes(sized);
  const measured = chosen.some((s) => s === "claude" || s === "codex");
  const upload = {
    /** Whether there is a choice: only where the chats would go up. */
    choice: !!plan?.leaveOut,
    keepHere,
    setKeepHere,
    of: (key: string) => {
      const s = measured ? sizeOf(key) : null;
      const n = s ? uploadBytes(s, out) : 0;
      return n ? about(n) : "";
    },
    total: !measured || !count ? "" : sizes === "failed" ? "The size couldn’t be worked out." : !sizes ? "Working out the size…" : `${about(uploadBytes(total, out)).replace("a", "A")} to upload. ${couldLeaveOut(total, out)}`.trim(),
  };
  const selection = {
    ...(upload.choice && keepHere ? { keepHere: true } : {}),
    previewId: plan?.previewId,
    claude: chosen.includes("claude"),
    codex: chosen.includes("codex"),
    others: chosen.filter(isOtherSource),
    folders: selected.map((p) => p.folder),
  };
  function toggle(id: SourceId, enabled: boolean) {
    setChosen((prev) => enabled ? [...prev, id] : prev.filter((key) => key !== id));
  }
  function reset() {
    setChosen([]);
    setLeft(new Set());
    setKeepHere(false);
  }
  return { upload, sources, projects, count, issues, selection, chosen, toggle, reset, left, setLeft };
}
