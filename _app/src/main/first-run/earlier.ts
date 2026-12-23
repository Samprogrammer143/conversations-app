// "Bring in your earlier chats?" (Figma "First run & projects", A2): the chats Claude Code and
// Codex already have on this PC, a project a row, before anything is listed or uploaded.

import path from "node:path";
import type { EarlierProject } from "../../shared/types";
import { claudeChats, codexChats, importChats, sameFolder } from "../import-chats";
import { LEFT_OUT, readLeftOut, writeLeftOut } from "../left-out";
import { shownPath } from "../projects";

export interface Earlier {
  /** Chosen already (at an earlier start that didn't get to the end). */
  decided(): boolean;
  find(): Promise<EarlierProject[]>;
  /** Brings in the projects in `folders`; the others' chats are left out. */
  choose(folders: string[]): Promise<void>;
}

export function earlierChats(a: { claudeDir: string; codexSessions: string; syncHome: string; version: string; /** False for a file that isn't a chat you had (a script's, or nothing typed). */ isChat: (id: string) => boolean; changed: () => void }): Earlier {
  const file = path.join(a.syncHome, LEFT_OUT);
  const projects = path.join(a.claudeDir, "projects");
  const idOf = (f: string) => path.basename(f, ".jsonl").toLowerCase();
  return {
    decided: () => readLeftOut(file) !== null,
    async find() {
      const [claude, codex] = await Promise.all([claudeChats(projects), codexChats(a.codexSessions)]);
      const has = new Set(claude.map((c) => idOf(c.file)));
      const rows: EarlierProject[] = [];
      const add = (folder: string, kind: "claude" | "codex") => {
        let r = rows.find((x) => sameFolder(x.folder, folder));
        if (!r) rows.push((r = { folder, name: path.basename(path.resolve(folder)) || folder, shown: shownPath(folder), claude: 0, codex: 0 }));
        r[kind]++;
      };
      for (const c of claude) if (a.isChat(idOf(c.file))) add(c.folder, "claude");
      // (Not one brought in before.)
      for (const c of codex) if (!has.has(c.id)) add(c.folder, "codex");
      return rows.sort((x, y) => y.claude + y.codex - (x.claude + x.codex) || x.name.localeCompare(y.name));
    },
    async choose(folders) {
      const wanted = (f: string) => folders.some((x) => sameFolder(x, f));
      const left = (await claudeChats(projects)).filter((c) => !wanted(c.folder)).map((c) => idOf(c.file));
      if (folders.length) await importChats({ toClaudeDir: a.claudeDir, claude: false, codex: true, folders, version: a.version, from: { claudeProjects: projects, codexSessions: a.codexSessions } });
      // Last: a start that was cut short asks again.
      writeLeftOut(file, left);
      a.changed();
    },
  };
}
