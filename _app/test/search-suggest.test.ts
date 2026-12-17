// "Did you mean": a suggestion that finds nothing either doesn't suggest another (two words
// only in tool output used to suggest each other until the stack ran out).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { openDb } from "../src/main/index/db";
import { Indexer } from "../src/main/index/indexer";
import { search, type QueryContext } from "../src/main/index/queries";

const CHAT = "cccccccc-0000-4000-8000-000000000001";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "search-suggest-"));

const lines = [
  { type: "user", uuid: "u1", parentUuid: null, isSidechain: false, sessionId: CHAT, message: { role: "user", content: "Run the checks" }, timestamp: "2026-11-20T10:00:00.000Z", cwd: "/x", promptSource: "typed" },
  { type: "assistant", uuid: "a1", parentUuid: "u1", isSidechain: false, sessionId: CHAT, message: { role: "assistant", model: "m", content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "npm run checks" } }] }, timestamp: "2026-11-20T10:00:10.000Z", cwd: "/x" },
  { type: "user", uuid: "u2", parentUuid: "a1", isSidechain: false, sessionId: CHAT, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "tset test" }] }, timestamp: "2026-11-20T10:00:20.000Z", cwd: "/x" },
  { type: "assistant", uuid: "a2", parentUuid: "u2", isSidechain: false, sessionId: CHAT, message: { role: "assistant", model: "m", content: [{ type: "text", text: "Done." }] }, timestamp: "2026-11-20T10:01:00.000Z", cwd: "/x" },
];

describe("search suggestions", () => {
  const projectsDir = path.join(root, "projects");
  const repoDir = path.join(root, "repo");
  fs.mkdirSync(path.join(projectsDir, "-x"), { recursive: true });
  fs.mkdirSync(repoDir, { recursive: true });
  fs.writeFileSync(path.join(projectsDir, "-x", `${CHAT}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const db = openDb(path.join(root, "index.db"));
  new Indexer(db, { projectsDir, repoDir, home: os.homedir(), thisMachine: "Home PC" }).scan();
  afterAll(() => {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const ctx: QueryContext = { thisMachine: "Home PC", now: Date.now(), running: new Set(), pending: new Map() };

  it("finds the words in tool output when asked to", () => {
    expect(search(db, "test", ctx, { includeTools: true }).hits.map((h) => h.id)).toEqual([CHAT]);
  });

  it("returns no hits and no suggestion when the near word finds nothing either", () => {
    const r = search(db, "tset", ctx);
    expect(r.hits).toEqual([]);
    expect(r.suggestion).toBeNull();
  });
});
