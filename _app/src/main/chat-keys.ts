// The API keys this workspace's chats get as environment variables (Settings > Keys, Figma K1):
// Claude Code chats when they start, Codex's app server when it starts. Never one that would
// change how the app, Claude Code, Codex or the system run (their folders, PATH and the like).

let source: () => Record<string, string> = () => ({});

export function setChatKeys(fn: () => Record<string, string>) {
  source = fn;
}

const RESERVED = /^(PATH|PATHEXT|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TEMP|TMP|SYSTEMROOT|WINDIR|COMSPEC|SHELL|NODE_OPTIONS|NODE_PATH|ELECTRON_.*|CLAUDE_.*|CODEX_.*|CONVERSATIONS_.*|ANTHROPIC_.*|GIT_.*|SSH_.*)$/i;

/** Whether a key's name may be given to chats (not one the app or the system needs as it is). */
export const keyNameAllowed = (name: string) => !RESERVED.test(name);

/** The keys chats get now, by name (none when the workspace's setting is off, or nothing opens). */
export function chatKeys(): Record<string, string> {
  try {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(source())) if (keyNameAllowed(k)) out[k] = v;
    return out;
  } catch {
    return {};
  }
}

/**
 * A .env file's NAME=value lines (Settings > Keys > Import a .env file): `export` before a name,
 * quotes round a value and # comments are allowed; the last of a name wins.
 */
export function parseEnvFile(text: string): [string, string][] {
  const out = new Map<string, string>();
  for (const raw of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]{0,127})\s*=\s*(.*)$/.exec(raw);
    if (!m) continue;
    let v = m[2].trim();
    const q = v[0];
    if ((q === '"' || q === "'") && v.lastIndexOf(q) > 0) {
      v = v.slice(1, v.lastIndexOf(q));
      if (q === '"') v = v.replace(/\\n/g, "\n").replace(/\\"/g, '"');
    } else v = v.replace(/\s+#.*$/, "").trim();
    if (v) out.set(m[1], v);
  }
  return [...out];
}
