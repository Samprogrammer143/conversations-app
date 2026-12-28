// The project you chose for a chat, and the projects' names, groups and order, as the index and the
// lists read them back from the workspace (another PC wrote them).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { openDb } from "../src/main/index/db";
import { Indexer } from "../src/main/index/indexer";
import { conversationDetail, listConversations, openProjects, search, sidebarData, storedEdits, storedProjects, type QueryContext } from "../src/main/index/queries";
import { NO_PROJECT, projectView } from "../src/main/projects";
import { recordsOf } from "../src/main/shared-projects";
import { projectRecordId, readAllEdits } from "../src/main/sync/repo-read";
// @ts-expect-error plain JavaScript
import * as engine from "../../_sync/engine.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "projects-shared-")));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const home = path.join(root, "home");
const web = path.join(home, "Documents", "web");
fs.mkdirSync(web, { recursive: true });
const chat = (k: number) => `aaaaaaaa-0000-4000-8000-00000000000${k}`;
const [LOOSE, INWEB, LOOSE2] = [chat(1), chat(2), chat(3)];
const ME = "11111111-0000-4000-8000-000000000001";
const LEO = "11111111-0000-4000-8000-000000000002";
const WEB = "folder:web";
const TAX = "folder:tax";
const projectsDir = path.join(root, "claude");
for (const [id, cwd] of [[LOOSE, home], [INWEB, web], [LOOSE2, home]]) {
  const dir = path.join(projectsDir, cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  const line = (type: string, k: number) => JSON.stringify({ type, uuid: `${id}-${k}`, parentUuid: k ? `${id}-0` : null, isSidechain: false, sessionId: id, timestamp: "2026-12-20T10:00:00.000Z", cwd, promptSource: "typed", message: k ? { role: "assistant", model: "m", content: [{ type: "text", text: "Done." }] } : { role: "user", content: "invoices please" } });
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${line("user", 0)}\n${line("assistant", 1)}\n`);
}
const repoDir = path.join(root, "sync", "repo");
const log = path.join(repoDir, "_state", "other.jsonl");
fs.mkdirSync(path.dirname(log), { recursive: true });
let clock = 0;
const say = (session: string, field: string, value: unknown, more: object = {}) => fs.appendFileSync(log, JSON.stringify({ hlc: `${String(++clock).padStart(15, "0")}-0000-other`, pc: "Other PC", at: "2026-12-20T10:00:00.000Z", session, field, value, ...more }) + "\n");
const project = (id: string, f: Record<string, unknown>, more: object = {}) => Object.entries({ projId: id, ...f }).forEach(([k, v]) => say(projectRecordId(id), k, v, more));

const db = openDb(path.join(root, "index.db"));
afterAll(() => db.close());
const ix = new Indexer(db, { projectsDir, repoDir, syncDir: path.join(root, "sync"), home, thisMachine: "PC" });
const folders = { [WEB]: web };
const ctx = (more: Partial<QueryContext> = {}, team?: QueryContext["team"]): QueryContext => ({ thisMachine: "PC", now: Date.now(), running: new Set(), pending: new Map(), projects: projectView({ added: [], names: {}, folders, generic: () => false, exists: () => true, records: recordsOf(storedProjects(db, team), new Map()).records }), team, ...more });
const side = (c = ctx()) => sidebarData(db, c, [], folders).projects.map((p) => [p.label, p.count, p.group ?? null]);
const inProject = (id: string, c = ctx()) => listConversations(db, { scope: { kind: "project", id }, filter: "all" }, c).rows.map((r) => r.id).sort();

describe("the project you chose", () => {
  it("without one, chats are where their folder says, and those in none are Not in a project", () => {
    ix.scan();
    expect(inProject(NO_PROJECT)).toEqual([LOOSE, LOOSE2]);
    expect(side().at(-1)).toEqual(["Not in a project", 2, null]);
  });
  it("wins in the list, the counts, search and the chat itself, which still runs in its own folder", () => {
    project(TAX, { projName: "Tax", projGroup: "Personal", projOrder: 1, projShown: true, projPlace: ["Documents", "tax"] });
    say(LOOSE, "project", TAX);
    say(INWEB, "project", null);
    const r = ix.scan();
    expect(r.projects).toBe(true);
    expect(r.changed.sort()).toEqual([LOOSE, INWEB]);
    expect(inProject(TAX)).toEqual([LOOSE]);
    expect(inProject(NO_PROJECT)).toEqual([INWEB, LOOSE2]);
    expect(side()).toContainEqual(["Tax", 1, "Personal"]);
    expect(search(db, "invoices", ctx()).hits.find((h) => h.id === LOOSE)?.projectLabel).toBe("Tax");
    const d = conversationDetail(db, INWEB, ctx(), folders)!;
    expect(d.row.projectLabel).toBe("Not in a project");
    expect(d.folder).toBe(web);
    expect(d.runsIn).toBe(WEB);
    // Read again, with nothing new: nothing is said to have changed.
    expect(ix.scan()).toMatchObject({ changed: [], projects: false });
  });
  it("shows before GitHub has it, and is worked out again after an undo", () => {
    expect(inProject(WEB, ctx({ pending: new Map([[LOOSE2, { project: WEB }]]) }))).toEqual([LOOSE2]);
    say(INWEB, "project", "");
    ix.scan();
    expect(inProject(WEB)).toEqual([INWEB]);
  });
});

describe("the list", () => {
  it("is in the workspace's order, those in a group together, chats in none last; one that's away says so", () => {
    project("folder:garden", { projGroup: "Personal", projOrder: 0, projShown: true, projPlace: ["Garden Plans"] });
    project("github.com/me/api", { projOrder: 5, projShown: true, projRepo: "https://github.com/me/api.git" });
    project(WEB, { projOrder: 9, projShown: true });
    project("folder:old", { projShown: false });
    ix.scan();
    expect(side().map((r) => r[0])).toEqual(["api", "web", "Garden Plans", "Tax", "Not in a project"]);
    const ps = sidebarData(db, ctx(), [], folders).projects;
    expect(ps.find((p) => p.id === "github.com/me/api")).toMatchObject({ away: true, canDownload: true });
    expect(ps.find((p) => p.id === "folder:garden")).toMatchObject({ away: true });
    expect(ps.find((p) => p.id === "folder:garden")?.canDownload).toBeFalsy();
    expect(ps.find((p) => p.id === WEB)?.away).toBeFalsy();
  });
  it("is each person's own in a team's workspace, and what names nobody is nobody's", () => {
    project(TAX, { projName: "Leo’s tax" }, { person: LEO });
    say(LOOSE, "project", WEB, { person: LEO });
    const teams = path.join(repoDir, "_shared", "team.json");
    fs.mkdirSync(path.dirname(teams), { recursive: true });
    fs.writeFileSync(teams, '{"team":true}');
    ix.scan();
    const team = (me: string | null) => ({ on: true, active: false, me, people: new Map(), owners: new Map() });
    const as = (me: string | null) => ctx({}, team(me));
    expect(inProject(WEB, as(LEO))).toEqual([INWEB, LOOSE].sort());
    expect(side(as(LEO)).map((r) => r[0])).toEqual(["Leo’s tax", "web", "Not in a project"]);
    // Someone new (or a PC that hasn't said whose it is): only the folders of the chats themselves.
    for (const me of [ME, null]) {
      expect(inProject(TAX, as(me))).toEqual([]);
      expect(side(as(me)).map((r) => [r[0], r[2]])).toEqual([["web", null], ["Not in a project", null]]);
      expect(storedEdits(db, LOOSE, team(me)).project).toBeNull();
      expect(storedEdits(db, projectRecordId(TAX), team(me)).projName).toBeNull();
    }
    // Not a team's any more: one list for every PC, whoever wrote it, the newest first.
    fs.rmSync(teams);
    ix.scan();
    for (const view of [{ ...team(ME), on: false }, { ...team(LEO), on: false }, undefined]) {
      expect(side(ctx({}, view))).toContainEqual(["Leo’s tax", 0, "Personal"]);
      expect(inProject(WEB, ctx({}, view))).toEqual([INWEB, LOOSE].sort());
    }
    project(TAX, { projName: "Tax" });
    ix.scan();
    expect(storedProjects(db, { ...team(LEO), on: false }).get(projectRecordId(TAX))?.projName).toBe("Tax");
  });
  it("what others can see: projects with a chat that went up, and isn't private or deleted", () => {
    // (None of these has gone up yet.)
    expect(openProjects(db, ctx())).toEqual({ projects: new Set(), chats: new Set() });
    db.exec(`UPDATE conversations SET repo_dir = 'x' WHERE id IN ('${LOOSE}', '${INWEB}')`);
    const pending = new Map([[LOOSE, { project: TAX }]]);
    expect(openProjects(db, ctx({ pending }))).toEqual({ projects: new Set([TAX, WEB]), chats: new Set([LOOSE, INWEB]) });
    // Private: also one the index hasn't heard about yet. Its own project is the engine's to keep.
    expect(openProjects(db, ctx({ pending }), (id) => id === LOOSE || id === LOOSE2)).toEqual({ projects: new Set([WEB]), chats: new Set([LOOSE, INWEB, LOOSE2]) });
    expect(openProjects(db, ctx({ pending: new Map([[INWEB, { deleted: true }]]) })).projects).toEqual(new Set([WEB]));
    expect(openProjects(db, ctx({ pending: new Map([[INWEB, { deleted: true }], [LOOSE, { deleted: true }]]) })).projects).toEqual(new Set());
  });
});

describe("the app's own reader and the engine", () => {
  it("say the same of whose a project is, however it was written", async () => {
    // (The engine finds its folder as it loads: one of its own for this.)
    const at = path.join(root, "same");
    const own = path.join(at, "repo");
    fs.mkdirSync(path.join(own, "_state"), { recursive: true });
    fs.mkdirSync(path.join(own, "_devices"));
    fs.mkdirSync(path.join(own, "_shared"));
    fs.writeFileSync(path.join(own, "_devices", "leos-pc.json"), JSON.stringify({ name: "Leo's PC", person: LEO }));
    fs.writeFileSync(path.join(own, "_devices", "new-pc.json"), JSON.stringify({ name: "New PC" }));
    const id = projectRecordId("folder:x");
    const line = (n: number, node: string, field: string, value: unknown, more: object = {}) => JSON.stringify({ hlc: `${String(n).padStart(15, "0")}-0000-${node}`, pc: node, at: "", session: id, field, value, ...more });
    fs.writeFileSync(path.join(own, "_state", "leos-pc.jsonl"), [line(1, "leos-pc", "projName", "one"), line(3, "leos-pc", "projGroup", "g"), line(5, "leos-pc", "projOrder", 1, { person: LEO })].join("\n"));
    fs.writeFileSync(path.join(own, "_state", "new-pc.jsonl"), [line(2, "new-pc", "projName", "two"), line(3, "leos-pc", "projGroup", "g", { person: ME }), line(9, "new-pc", "projOrder", 2)].join("\n"));
    vi.resetModules();
    const was = process.env.CLAUDE_SYNC_HOME;
    process.env.CLAUDE_SYNC_HOME = at;
    // @ts-expect-error plain JavaScript
    const e = await import("../../_sync/engine.mjs?own");
    if (was === undefined) delete process.env.CLAUDE_SYNC_HOME;
    else process.env.CLAUDE_SYNC_HOME = was;
    const both = () => {
      const { sessions, personal } = e.readStateLogs() as { sessions: Map<string, object>; personal: Map<string, object> };
      const flat = (m: Map<string, object>, of: (k: string) => string) => [...m].map(([k, f]) => [of(k), Object.fromEntries(Object.entries(f).map(([n, x]) => [n, (x as { value: unknown }).value]))] as const);
      const theirs = Object.fromEntries([...flat(sessions, (k) => ` ${k}`), ...flat(personal, (k) => k)]);
      expect(Object.fromEntries(readAllEdits(own).projects)).toEqual(theirs);
      return theirs;
    };
    expect(both()).toEqual({ [` ${id}`]: { projName: "two", projGroup: "g", projOrder: 2 } });
    fs.writeFileSync(path.join(own, "_shared", "team.json"), '{"team":true}');
    // (Leo's PC's own, but not what was given to someone else; the new PC is nobody's yet.)
    expect(both()).toEqual({ [`${LEO} ${id}`]: { projName: "one", projOrder: 1 }, [`${ME} ${id}`]: { projGroup: "g" }, [` ${id}`]: { projName: "two", projGroup: "g", projOrder: 2 } });
  });
  it("give a project's record the same id, and refuse the same values", () => {
    const bad: [string, unknown][] = [["projPlace", ["C:\\Users\\me"]], ["projPlace", ["..", "x"]], ["projPlace", "Documents"], ["projRepo", "https://me:pw@github.com/a/b.git"], ["projName", "a\nb"], ["projOrder", "1"], ["projShown", "yes"]];
    const id = projectRecordId("folder:bad");
    for (const [f, v] of bad) {
      say(id, f, v);
      expect(engine.validValue?.(f, v) ?? false, `${f} ${JSON.stringify(v)}`).toBe(false);
    }
    expect(readAllEdits(repoDir).projects.get(` ${id}`)).toBeUndefined();
    if (engine.projectRecordId) expect(engine.projectRecordId("folder:bad")).toBe(id);
  });
});
