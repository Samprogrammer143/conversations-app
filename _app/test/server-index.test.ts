// A chat on your own server stays that folder's chat, whatever its lines say about where it is; and
// ssh's helper program can't be made to run anything.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openDb } from "../src/main/index/db";
import { Indexer } from "../src/main/index/indexer";
import { encodeCwd, projectIdForCwd } from "../src/main/sync/repo-read";
import { makeStandIn } from "../src/main/servers";
import { askEnv } from "../src/main/servers/askpass";

const ID = "11111111-2222-4333-8444-555555555555";
let dir: string;
beforeEach(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), "server-index-"))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it.each(["packages\\web", "elsewhere"])("Claude went into a subfolder, or the server says another folder: %s", (where) => {
  const standIn = path.join(dir, "servers", "ab", "api @ cloud");
  // A folder of this PC with the same name as the subfolder.
  const mine = path.join(dir, "web");
  for (const d of [standIn, mine]) fs.mkdirSync(d, { recursive: true });
  const serversFile = path.join(dir, "servers.json");
  fs.writeFileSync(serversFile, JSON.stringify({ folders: [{ dir: standIn, server: "ab", path: "/home/sam/api", name: "api" }] }));
  const chats = path.join(dir, "projects", encodeCwd(standIn));
  fs.mkdirSync(chats, { recursive: true });
  const line = (type: string, cwd: string, n: number) => JSON.stringify({ type, uuid: `${n}1111111-2222-4333-8444-00000000000c`, parentUuid: null, isSidechain: false, userType: "external", promptSource: "typed", sessionId: ID, timestamp: `2026-12-24T01:00:0${n}.000Z`, cwd, entrypoint: "cli", message: { role: type, content: "Hello" } });
  fs.writeFileSync(path.join(chats, `${ID}.jsonl`), [line("user", standIn, 1), line("assistant", where === "elsewhere" ? mine : path.join(standIn, where), 2)].join("\n") + "\n");
  const db = openDb(path.join(dir, "index.db"));
  try {
    db.prepare("INSERT INTO app_sessions (conversation_id, cwd, created_at) VALUES (?, ?, ?)").run(ID, standIn, "2026-12-24");
    new Indexer(db, { projectsDir: path.join(dir, "projects"), repoDir: path.join(dir, "repo"), home: dir, thisMachine: "This PC", serversFile }).scan();
    const row = db.prepare("SELECT cwd, project_id FROM conversations WHERE id = ?").get(ID) as { cwd: string; project_id: string };
    expect(row.cwd).toBe(standIn);
    expect(row.project_id).toMatch(/^folder:api/);
  } finally {
    db.close();
  }
});

it("a question that is an option of Node's runs nothing", async () => {
  const asked: string[] = [];
  const a = await askEnv(dir, async (q) => (asked.push(q), "answer"));
  try {
    const out = path.join(dir, "ran.txt");
    for (const q of [`--eval=require('fs').writeFileSync(${JSON.stringify(out)},'x')`, `-e`, `-pe`]) {
      const r = spawnSync(process.execPath, [q], { env: a.env, cwd: dir, encoding: "utf8", timeout: 10_000 });
      expect(r.stdout.trim()).toBe("");
    }
    expect(fs.existsSync(out)).toBe(false);
    expect(asked).toEqual([]);
  } finally {
    a.release();
  }
});

it("a folder on a server is a project of its own when this PC's folders are inside a repository", async () => {
  spawnSync("git", ["init", "-q", dir]);
  spawnSync("git", ["-C", dir, "remote", "add", "origin", "https://github.com/someone/dotfiles.git"]);
  const engine = (await import("../../_sync/engine.mjs" as string)) as { projectInfo(cwd: string): { id: string } };
  for (const [name, id] of [["api @ cloud", "folder:api-cloud"], ["web @ cloud", "folder:web-cloud"]]) {
    const standIn = path.join(dir, "servers", "ab", name);
    makeStandIn(standIn);
    makeStandIn(standIn);
    expect(projectIdForCwd(standIn, os.homedir()).projectId).toBe(id);
    expect(engine.projectInfo(standIn).id).toBe(id);
  }
});
