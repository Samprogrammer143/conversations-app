// Persistent mode against the real `codex app-server` signed in on this PC. Off unless
// CODEX_LIVE=1 (it uses the ChatGPT plan's quota): CODEX_LIVE=1 npx vitest run test/codex-goal-live.test.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const dir = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "codex-goal-live-"));
  process.env.CONVERSATIONS_DATA_DIR = dir;
  // Its chat is written here, never among your real chats.
  process.env.CLAUDE_CONFIG_DIR = require("node:path").join(dir, "claude");
});
vi.mock("../src/main/log", () => ({ log: (...a: unknown[]) => console.log("[log]", ...a) }));

const live = process.env.CODEX_LIVE === "1";
const { CodexChatSession } = await import("../src/main/codex/session");
const { codexHub } = await import("../src/main/codex/server");
const { readEntries } = await import("../src/main/codex/history");

describe.skipIf(!live)("Persistent mode through the real Codex", () => {
  it("a tiny goal runs by itself to complete, written to the transcript", async () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "codex-goal-work-"));
    const transcript = path.join(work, "t.jsonl");
    const s = new CodexChatSession({ cwd: work, claudePath: "claude", machine: "Home PC", model: "gpt-6-luna", permissionMode: "plan", transcript });
    s.persistNext(60_000);
    s.send("Reply with the single word DONE. That completes the goal.");
    const t0 = Date.now();
    while (!((s.status as { goal?: { status: string } }).goal?.status === "complete" && !s.busy)) {
      if (Date.now() - t0 > 180_000) throw new Error(`timed out: ${JSON.stringify(s.status)}`);
      await new Promise((r) => setTimeout(r, 500));
    }
    // A new chat writes its own transcript (under the projects folder).
    const said = readEntries((s as unknown as { file: string }).file).filter((e) => e.type === "assistant").map((e) => JSON.stringify(e.message?.content));
    console.log("goal", JSON.stringify((s.status as { goal?: unknown }).goal), said);
    expect(said.join(" ")).toMatch(/DONE/);
    s.close();
    codexHub.stop();
  }, 240_000);
});
