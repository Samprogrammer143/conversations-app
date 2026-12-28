// Asks Claude one question, with your own sign-in: no tools, no settings, no servers, and no chat
// is made of it. The strongest model there is ("opus" follows Claude's updates): a wrong guess
// about someone's work costs them more than the answer does.

import os from "node:os";
import { query } from "./chat/sdk";
import { isAuthError, isLimitError } from "./chat/session";
import type { Answer } from "./ask-ai";
import { log } from "./log";

const LONGEST_MS = 5 * 60_000;

export async function askClaude(claudePath: string | null, system: string, prompt: string): Promise<Answer> {
  if (!claudePath) return { problem: "Claude Code isn’t installed here", kind: "missing" };
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), LONGEST_MS);
  const env: Record<string, string | undefined> = { ...process.env, CLAUDE_SYNC_DISABLE: "1", ENABLE_CLAUDEAI_MCP_SERVERS: "false" };
  delete env.ELECTRON_RUN_AS_NODE;
  const failed = (msg: string): Answer => {
    log("projects", `asking Claude failed: ${msg.slice(0, 300)}`);
    if (abort.signal.aborted) return { problem: "Claude took too long", kind: "other" };
    if (isLimitError(msg)) return { problem: "Claude’s usage limit is reached", kind: "limit" };
    return isAuthError(msg) ? { problem: "Claude isn’t signed in", kind: "missing" } : { problem: "Claude didn’t answer", kind: "other" };
  };
  const q = query({
    prompt,
    options: {
      cwd: os.homedir(), pathToClaudeCodeExecutable: claudePath, model: "opus", permissionMode: "default", persistSession: false, settingSources: [], tools: [], strictMcpConfig: true, mcpServers: {},
      systemPrompt: system, maxTurns: 1, abortController: abort, canUseTool: async () => ({ behavior: "deny", message: "There are no tools here." }), env, stderr: (d: string) => log("projects", d.trim().slice(0, 300)),
    },
  });
  try {
    let last = "";
    for await (const m of q as AsyncIterable<{ type: string; [k: string]: unknown }>) {
      if (m.type === "assistant") {
        const text = ((m.message as { content?: { type: string; text?: string }[] })?.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
        if (text) last = text;
        if (m.error) return failed(m.error === "rate_limit" ? "usage limit reached" : `${String(m.error)} ${text}`);
      } else if (m.type === "result") {
        const words = typeof m.result === "string" ? m.result : "";
        if (m.subtype === "success" && !m.is_error) return { text: words || last };
        return failed([words, ...(Array.isArray(m.errors) ? m.errors.map(String) : []), String(m.subtype)].join(" "));
      }
    }
    return failed("it stopped before answering");
  } catch (e) {
    return failed((e as Error).message);
  } finally {
    clearTimeout(timer);
    try {
      q.close();
    } catch {}
  }
}
