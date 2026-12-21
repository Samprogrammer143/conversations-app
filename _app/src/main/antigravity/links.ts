// Which Antigravity conversation carries each chat, and how far into the chat's transcript it has
// seen (so a later turn hands it only what it hasn't: Claude's or Codex's turns since).

import fs from "node:fs";
import path from "node:path";
import { appDataDir } from "../paths";
import { log } from "../log";

export interface AgyLink {
  sessionId: string;
  /** The last transcript entry the Antigravity conversation has seen. */
  seenUuid: string | null;
}

const linksFile = () => path.join(appDataDir(), "antigravity-sessions.json");

function readAll(): Record<string, AgyLink> {
  try {
    const v = JSON.parse(fs.readFileSync(linksFile(), "utf8"));
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

export function agyLinkFor(conversationId: string): AgyLink | null {
  const l = readAll()[conversationId];
  return l && typeof l.sessionId === "string" ? l : null;
}

export function saveAgyLink(conversationId: string, link: AgyLink | null) {
  const all = readAll();
  if (link) all[conversationId] = link;
  else delete all[conversationId];
  try {
    fs.mkdirSync(path.dirname(linksFile()), { recursive: true });
    fs.writeFileSync(linksFile(), JSON.stringify(all));
  } catch (e) {
    log("antigravity", `couldn't save the session links: ${(e as Error).message}`);
  }
}

/** Whether Antigravity has answered any chat here (its usage is read only then). */
export const anyAgyLinks = () => Object.keys(readAll()).length > 0;
