import type { LeaveOut, UploadSize } from "./upload-size";

export const importLabels = {
  claude: "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
  orca: "Orca",
  t3: "T3 Code",
  copilot: "GitHub Copilot",
  cursor: "Cursor",
  gemini: "Gemini CLI",
  opencode: "OpenCode",
  jetbrains: "JetBrains AI",
  cline: "Cline",
  roo: "Roo Code",
  kilo: "Kilo Code",
  pi: "Pi",
  amazonq: "Amazon Q Developer",
  continue: "Continue",
  vibe: "Mistral Vibe",
  kiro: "Kiro",
  goose: "Goose",
  zed: "Zed",
  exports: "Exported files",
};

export type SourceId = keyof typeof importLabels;
export type OtherSource = Exclude<SourceId, "claude" | "codex">;
export const sourceIds = Object.keys(importLabels) as SourceId[];
export const isOtherSource = (key: unknown): key is OtherSource =>
  typeof key === "string" && key !== "claude" && key !== "codex" && Object.hasOwn(importLabels, key);

export interface ChatSource {
  chats: number;
  projects: { folder: string; chats: number }[];
  since: string | null;
}

export interface ImportPlan {
  previewId?: string;
  syncs?: boolean;
  /** What the workspace's sync leaves out; null when it isn't synced, or its engine can't (nor keep chats back). */
  leaveOut?: LeaveOut | null;
  claude: ChatSource | null;
  codex: ChatSource | null;
  others?: Partial<Record<OtherSource, ChatSource>>;
  issues?: Partial<Record<OtherSource, number>>;
}

export interface ImportSelection {
  previewId?: string;
  claude: boolean;
  codex: boolean;
  others?: OtherSource[];
  folders: string[] | null;
  /** Not uploaded until you say so (Settings > Sync). */
  keepHere?: boolean;
}

/** About what each project's chats add to GitHub, by folderKey. */
export type ImportSizes = Record<"claude" | "codex", Record<string, UploadSize>>;
export interface KeptChats {
  leaveOut: LeaveOut;
  projects: { folder: string; chats: number; size: UploadSize }[];
}

export interface ImportCounts {
  claude: number;
  codex: number;
  other?: number;
  skipped: number;
  writeFailures?: number;
}

export function availableSources(plan: ImportPlan | null) {
  return sourceIds.flatMap((id) => {
    const source = id === "claude" || id === "codex" ? plan?.[id] : plan?.others?.[id];
    return source ? [{ id, label: importLabels[id], ...source }] : [];
  });
}
