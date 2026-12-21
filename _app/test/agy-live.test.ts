// The Gemini chat against the real `agy acp`, signed in on this PC. Off unless AGY_LIVE=1 (it
// uses the account's quota): AGY_LIVE=1 npx vitest run test/agy-live.test.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const dir = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "agy-live-"));
  process.env.CONVERSATIONS_DATA_DIR = dir;
  process.env.CLAUDE_CONFIG_DIR = require("node:path").join(dir, "claude");
});
vi.mock("../src/main/log", () => ({ log: (...a: unknown[]) => console.log("[log]", ...a) }));

const live = process.env.AGY_LIVE === "1";
const { AgyChatSession } = await import("../src/main/antigravity/session");
const { readEntries } = await import("../src/main/codex/history");
const { agyAccount, agyUsage } = await import("../src/main/antigravity/locate");
const { agyModels } = await import("../src/main/antigravity/models");

const work = fs.mkdtempSync(path.join(os.tmpdir(), "agy-live-work-"));
type S = InstanceType<typeof AgyChatSession>;
async function until(s: S, test: () => boolean, ms = 120_000) {
  const t0 = Date.now();
  while (!test()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out; status ${JSON.stringify(s.status)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
const idle = (s: S) => () => !s.busy && (s.status.state === "idle" || s.status.state === "error");
const fileOf = (s: S) => (s as unknown as { file: string }).file;
const lines = (file: string) =>
  readEntries(file)
    .filter((e) => e.type === "assistant" || e.type === "user")
    .map((e) => {
      const c = e.message?.content;
      return `${e.type}:${typeof c === "string" ? c : (c as { type: string; text?: string; name?: string }[]).map((b) => b.text ?? b.name ?? b.type).join("|")}`.slice(0, 160);
    });

describe.skipIf(!live)("Gemini through the real Antigravity", () => {
  it("is signed in, lists its models and reads its usage", async () => {
    const a = await agyAccount();
    console.log("account", a);
    expect(a.signedIn).toBe(true);
    const models = await agyModels();
    console.log("models", models.map((m) => `${m.value} ${m.label} [${m.efforts?.join(",")}]`));
    expect(models.some((m) => m.value === "gemini-helium")).toBe(true);
    const u = await agyUsage(true);
    console.log("usage", JSON.stringify(u));
    expect(u?.meters.length).toBeGreaterThan(0);
  }, 120_000);

  it("chats, asks before a command, and carries on in a new process", async () => {
    const s = new AgyChatSession({ cwd: work, claudePath: "claude", machine: "Home PC", model: "gemini-helium", permissionMode: "default" });
    s.send("Remember the code word KESTREL. Reply in one short sentence.");
    await until(s, idle(s));
    console.log(lines(fileOf(s)));
    expect(s.status.state).toBe("idle");
    s.send("Run the shell command `echo pigeon-live` and tell me exactly what it printed.");
    await until(s, () => s.status.state === "waiting-approval" || idle(s)());
    const req = s.pendingRequests()[0];
    console.log("approval", req && { title: req.title, body: req.body, tool: req.toolName });
    if (req) s.respond(req.requestId, "allow");
    await until(s, idle(s));
    const id = s.id!;
    const file = fileOf(s);
    s.close();
    const b = new AgyChatSession({ cwd: work, claudePath: "claude", machine: "Home PC", model: "gemini-helium", permissionMode: "default", resume: id, transcript: file });
    b.send("What code word did I give you? Reply with just the word.");
    await until(b, idle(b));
    const all = lines(file);
    console.log(all);
    expect(all.at(-1)).toMatch(/KESTREL/i);
    // The replay on load wasn't written again.
    expect(all.filter((l) => l.startsWith("user:Remember the code word"))).toHaveLength(1);
    b.close();
  }, 300_000);
});
