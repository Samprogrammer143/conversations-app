import { useState } from "react";
import { availableSources, importLabels, isOtherSource, type ImportPlan, type SourceId } from "../../shared/chat-import";

export function useChatSelection(plan: ImportPlan | null) {
  const [chosen, setChosen] = useState<SourceId[]>([]);
  const [left, setLeft] = useState(new Set<string>());
  const sources = availableSources(plan);
  // Match the importer's sameFolder comparison so a second spelling of
  // a chosen project can never appear unchecked and still be imported.
  const byFolder = new Map<string, { key: string; folder: string; chats: number }>();
  for (const source of sources) {
    if (!chosen.includes(source.id)) continue;
    for (const { folder, chats } of source.projects) {
      const key = folder.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
      const match = byFolder.get(key);
      if (match) match.chats += chats;
      else byFolder.set(key, { key, folder, chats });
    }
  }
  const projects = [...byFolder.values()].sort((a, b) => b.chats - a.chats);
  const selected = projects.filter((p) => !left.has(p.key));
  const count = selected.reduce((n, p) => n + p.chats, 0);
  const issues = Object.entries(plan?.issues ?? {}).map(([id, n]) => `${importLabels[id as SourceId]} (${n})`).join(", ");
  const selection = {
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
  }
  return { sources, projects, count, issues, selection, chosen, toggle, reset, left, setLeft };
}
