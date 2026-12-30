// "Bring in your earlier chats?": what is counted, and that the projects you turn off stay out of
// the list until you bring them in after all.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb } from "../src/main/index/db";
import { Indexer } from "../src/main/index/indexer";
import { bringBack, readLeftOut } from "../src/main/left-out";
import { earlierChats } from "../src/main/first-run/earlier";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "left-out-"));
afterAll(() => fs.rmSync(base, { recursive: true, force: true }));
const A = "11111111-2222-4333-8444-00000000000a";
const B = "11111111-2222-4333-8444-00000000000b";
const C = "11111111-2222-4333-8444-00000000000c";
let n = 0;
let dir = "";
const chat = (folder: string, id: string, cwd: string) => {
  const d = path.join(dir, ".claude", "projects", folder);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, `${id}.jsonl`), JSON.stringify({ type: "user", cwd, sessionId: id, message: { role: "user", content: "hi" } }) + "\n");
};
const site = path.join(base, "site");
const old = path.join(base, "old");
const make = (isChat = (_: string) => true) => {
  const changed = vi.fn();
  return { changed, e: earlierChats({ claudeDir: path.join(dir, ".claude"), codexSessions: path.join(dir, "codex"), syncHome: path.join(dir, "sync"), version: "test", isChat, changed }) };
};
const file = () => path.join(dir, "sync", "left-out.json");

beforeEach(() => {
  dir = path.join(base, String(n++));
  chat("site", A, site);
  chat("site", B, site);
  chat("old", C, old);
});

describe("Earlier chats", () => {
  it("are counted by project, the fullest first, without files that aren't chats", async () => {
    expect((await make().e.find()).map((p) => [p.name, p.claude, p.codex])).toEqual([["site", 2, 0], ["old", 1, 0]]);
    expect((await make((id) => id !== C).e.find()).map((p) => p.name)).toEqual(["site"]);
  });

  it("keeps a private Claude chat and its fork out even alongside a chosen chat", async () => {
    const blocked = new Set<string>();
    const e = earlierChats({ claudeDir: path.join(dir, ".claude"), codexSessions: path.join(dir, "codex"),
      syncHome: path.join(dir, "sync"), version: "test", isChat: () => true, changed: vi.fn(), blocked: () => blocked });
    const fork = path.join(dir, ".claude", "projects", "site", B + ".jsonl");
    fs.appendFileSync(fork, `{"forkedFrom": { "sessionId": "${C}" }}\n`);
    await e.find();
    blocked.add(C);
    await e.choose([site, old]);
    expect(readLeftOut(file())).toEqual(new Set([B, C]));
    // One that is private in this workspace itself stays in the list: the sync never uploads it.
    fs.writeFileSync(path.join(dir, "sync", "private.json"), JSON.stringify({ chats: { [C]: {} } }));
    await e.choose([site, old]);
    expect(readLeftOut(file())).toEqual(new Set([B]));
    await e.choose([site]);
    expect(readLeftOut(file())).toEqual(new Set([B, C]));
  });

  it("stay out when you turn their project off, whatever files they're in", async () => {
    const { e, changed } = make();
    expect(e.decided()).toBe(false);
    await e.choose([site]);
    expect(e.decided()).toBe(true);
    // (Your own Claude Code chats, where they always were: not imports.)
    expect(fs.existsSync(path.join(dir, "sync", "chat-imports.json"))).toBe(false);
    expect([...readLeftOut(file())!]).toEqual([C]);
    expect(changed).toHaveBeenCalled();
    bringBack(file(), [C]);
    expect(readLeftOut(file())!.size).toBe(0);
  });

  it("all stay out with Not now, and all come in with every project on", async () => {
    await make().e.choose([]);
    expect([...readLeftOut(file())!].sort()).toEqual([A, B, C]);
    await make().e.choose([site, old]);
    expect(readLeftOut(file())!.size).toBe(0);
  });

  it("are still known when the list is damaged or gone", async () => {
    await make().e.choose([site]);
    fs.writeFileSync(file(), "\0\0\0");
    expect([...readLeftOut(file())!]).toEqual([C]);
    fs.rmSync(file());
    expect([...readLeftOut(file())!]).toEqual([C]);
  });

  it("that GitHub has are listed with what is new here", async () => {
    await make().e.choose([site]);
    const said = (text: string, k: number) => JSON.stringify({ type: "user", uuid: `${k}1111111-2222-4333-8444-00000000000c`, parentUuid: null, timestamp: `2026-12-0${k}T10:00:00.000Z`, isSidechain: false, userType: "external", entrypoint: "cli", promptSource: "typed", cwd: old, sessionId: C, message: { role: "user", content: text } }) + "\n";
    fs.writeFileSync(path.join(dir, ".claude", "projects", "old", `${C}.jsonl`), said("hi", 1) + said("more", 2));
    const at = path.join(dir, "repo", "old", C);
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, "meta.json"), JSON.stringify({ sessionId: C, title: "Old" }));
    fs.writeFileSync(path.join(at, "transcript.jsonl"), said("hi", 1));
    const db = openDb(path.join(dir, "index.db"));
    new Indexer(db, { projectsDir: path.join(dir, ".claude", "projects"), repoDir: path.join(dir, "repo"), home: dir, thisMachine: "This PC", leftOutFile: file() }).scan();
    expect((db.prepare("SELECT local_path FROM conversations WHERE id = ?").get(C) as { local_path: string }).local_path).toContain(`${C}.jsonl`);
    db.close();
  });

  it("aren't listed, and are again once brought back", async () => {
    await make().e.choose([site]);
    const db = openDb(path.join(dir, "index.db"));
    const ix = new Indexer(db, { projectsDir: path.join(dir, ".claude", "projects"), repoDir: path.join(dir, "repo"), home: dir, thisMachine: "This PC", leftOutFile: file() });
    const ids = () => (ix.scan(), (db.prepare("SELECT id FROM conversations ORDER BY id").all() as { id: string }[]).map((r) => r.id));
    expect(ids()).toEqual([A, B]);
    bringBack(file(), [C]);
    expect(ids()).toEqual([A, B, C]);
    db.close();
  });

  it("no choice, or a damaged file, leaves nothing out", () => {
    expect(readLeftOut(file())).toBeNull();
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), "{");
    expect(readLeftOut(file())).toBeNull();
    fs.writeFileSync(file(), JSON.stringify({ ids: ["../x", 3, A] }));
    expect([...readLeftOut(file())!]).toEqual([A]);
  });
});
