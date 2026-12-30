// Preview local chats before anything is listed or uploaded.

import type { OtherSource } from "../../shared/chat-import";
import type { Preview } from "../chat-import/sources";
import path from "node:path";
import type { EarlierProject } from "../../shared/types";
import { allowedClaudeChats, claudeChats, codexChats, importChats, previewOther, sameFolder } from "../import-chats";
import { LEFT_OUT, readLeftOut, writeLeftOut } from "../left-out";
import { shownPath } from "../projects";
import { readPrivate } from "../sync/team-read";

export interface Earlier {
  /** Chosen already (at an earlier start that didn't get to the end). */
  decided(): boolean;
  find(): Promise<EarlierProject[]>;
  issues?(): OtherSource[];
  /** Brings in the projects in `folders`; the others' chats are left out. */
  choose(folders: string[], others?: OtherSource[]): Promise<void>;
}

export function earlierChats(a: { blocked?: () => Set<string>; preview?: Preview; claudeDir: string; codexSessions: string; syncHome: string; version: string; /** False for a file that isn't a chat you had (a script's, or nothing typed). */ isChat: (id: string) => boolean; changed: () => void }): Earlier {
  const file = path.join(a.syncHome, LEFT_OUT);
  const projects = path.join(a.claudeDir, "projects");
  function exclusions() {
    if (a.blocked) return a.blocked();
    const entries = readPrivate(a.syncHome);
    if (!entries) throw new Error("The private chat list couldn't be read.");
    return new Set(Object.keys(entries).map((id) => id.toLowerCase()));
  }
  // Private here already: the sync never uploads those, and they stay in the list.
  const keptHere = () => new Set(Object.keys(readPrivate(a.syncHome) ?? {}).map((id) => id.toLowerCase()));
  let issues: OtherSource[] = [];
  let previewedCodex = new Set<string>();
  let previewedClaude: Set<string> | undefined;
  const idOf = (f: string) => path.basename(f, ".jsonl").toLowerCase();
  return {
    issues: () => issues,
    decided: () => readLeftOut(file) !== null,
    async find() {
      const [claude, codex] = await Promise.all([claudeChats(projects), codexChats(a.codexSessions)]);
      const blocked = exclusions();
      const has = new Set([...blocked, ...claude.map((c) => idOf(c.file))]);
      previewedCodex = new Set(codex.filter((c) => !has.has(c.id)).map((c) => c.id));
      const rows: EarlierProject[] = [];
      const add = (folder: string, kind: "claude" | "codex" | OtherSource) => {
        let r = rows.find((x) => sameFolder(x.folder, folder));
        if (!r) rows.push((r = { folder, name: path.basename(path.resolve(folder)) || folder, shown: shownPath(folder), claude: 0, codex: 0 }));
        if (kind === "claude" || kind === "codex") r[kind]++;
        else {
          r.others ??= {};
          r.others[kind] = (r.others[kind] ?? 0) + 1;
        }
      };
      previewedClaude = new Set();
      for (const c of await allowedClaudeChats(claude, blocked)) if (a.isChat(idOf(c.file))) {
        previewedClaude.add(idOf(c.file));
        add(c.folder, "claude");
      }
      // (Not one brought in before.)
      for (const c of codex) if (previewedCodex.has(c.id)) add(c.folder, "codex");
      if (a.preview) {
        const result = await previewOther(a.preview, has);
        issues = Object.keys(result.issues) as OtherSource[];
        const { chats } = result;
        for (const c of chats.values()) add(c.folder, c.source);
      }
      const count = (r: EarlierProject) => r.claude + r.codex + Object.values(r.others ?? {}).reduce((n, m) => n + m, 0);
      // With no import screen there is no later choose() to protect these.
      if (!rows.length && !issues.length && claude.length && blocked.size) writeLeftOut(file, claude.map((c) => idOf(c.file)).filter((id) => !keptHere().has(id)));
      return rows.sort((x, y) => count(y) - count(x) || x.name.localeCompare(y.name));
    },
    async choose(folders, others = []) {
      const wanted = (f: string) => folders.some((x) => sameFolder(x, f));
      const existing = await claudeChats(projects);
      const selected = new Set((await allowedClaudeChats(existing, exclusions()))
        .filter((c) => wanted(c.folder) && (!previewedClaude || previewedClaude.has(idOf(c.file)))).map((c) => idOf(c.file)));
      const kept = keptHere();
      const left = existing.filter((c) => !selected.has(idOf(c.file)) && !(kept.has(idOf(c.file)) && wanted(c.folder))).map((c) => idOf(c.file));
      if (folders.length) await importChats({ toClaudeDir: a.claudeDir, claude: false, codex: true, others, folders, except: exclusions(), onlyCodex: previewedCodex, version: a.version, from: { preview: a.preview, claudeProjects: projects, codexSessions: a.codexSessions } });
      // Last: a start that was cut short asks again.
      writeLeftOut(file, left);
      a.changed();
    },
  };
}
