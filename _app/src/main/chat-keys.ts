// The API keys this workspace's chats get as environment variables (Settings > Keys, Figma K1):
// Claude Code chats when they start, Codex's app server when it starts. Never one that would
// change how the app, Claude Code, Codex or the system run (their folders, PATH and the like).

let source: () => Record<string, string> = () => ({});

export function setChatKeys(fn: () => Record<string, string>) {
  source = fn;
}

// The app's, Claude Code's and Codex's own; the system's folders and shells; what changes where
// traffic goes or which certificates are trusted (proxies, CA files); what loads code into Node,
// Python, npm or a shell; and where OpenAI's traffic goes.
const RESERVED = new RegExp(
  "^(" +
    [
      "PATH", "PATHEXT", "HOME", "HOMEDRIVE", "HOMEPATH", "USERPROFILE", "USERNAME", "USERDOMAIN", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "TMPDIR",
      "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PROGRAMFILES.*", "PROGRAMW6432", "PROGRAMDATA", "COMMONPROGRAMFILES.*", "PSMODULEPATH",
      "SHELL", "BASH_ENV", "ENV", "ZDOTDIR", "PROMPT_COMMAND", "IFS", "DYLD_.*", "LD_.*",
      ".*_PROXY", "SSL_.*", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE", "GIT_.*", "SSH_.*", "GNUPGHOME",
      "NODE_.*", "NPM_CONFIG_.*", "YARN_.*", "PNPM_.*", "PYTHON.*", "PIP_.*", "PERL5.*", "RUBY.*", "JAVA_TOOL_OPTIONS", "_JAVA_OPTIONS",
      "BUN_.*", "DENO_.*", "CARGO_.*", "RUSTUP_.*", "GO.*",
      "ELECTRON_.*", "CLAUDE_.*", "CODEX_.*", "CONVERSATIONS_.*", "ANTHROPIC_.*", "MCP_.*", "MAX_MCP_.*", "MAX_THINKING_TOKENS", "DISABLE_.*", "BASH_.*",
      "OPENAI_BASE_URL", "OPENAI_API_BASE", "OPENAI_ORG.*", "OPENAI_PROJECT.*", "DEBUG",
    ].join("|") +
    ")$",
  "i",
);

/**
 * Whether a key's name may be given to chats: not one the app or the system needs as it is, and
 * not one already set for the app on this PC (a key never quietly replaces a setting you made).
 */
export const keyNameAllowed = (name: string) => !RESERVED.test(name) && !Object.keys(process.env).some((k) => k.toLowerCase() === name.toLowerCase());

/** Never in Codex's own server (it could take one as its sign-in); its commands still get them. */
export const codexServerKey = (name: string) => !/^OPENAI_/i.test(name);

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
 * A .env file's NAME=value lines (Settings > Passwords & keys > Import a .env file): `export` before a name,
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
    } else if (q === '"' || q === "'") continue; // A value over several lines (a PEM file): not a key to bring over.
    else v = v.replace(/\s+#.*$/, "").trim();
    if (v && !v.includes("\0")) out.set(m[1], v);
  }
  return [...out];
}
