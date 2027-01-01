// Projects added on this PC: made, opened, named, and shown in the sidebar with or without chats.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { openDb } from "../src/main/index/db";
import { Indexer } from "../src/main/index/indexer";
import { listConversations, sidebarData, type QueryContext } from "../src/main/index/queries";
import { createProject, nameProblem, projectFor, projectView, shownPath } from "../src/main/projects";
import { sanitizeSettingsPatch } from "../src/main/settings";
// @ts-expect-error plain JavaScript
import { folderKey } from "../../_sync/engine.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "projects-test-")));
const home = path.join(root, "home");
const docs = path.join(home, "Documents");
fs.mkdirSync(docs, { recursive: true });
const repo = (dir: string, url: string) => {
  fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".git", "config"), `[remote "origin"]\n\turl = ${url}\n`);
};
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("a new project", () => {
  it("gets an empty folder of its name, and an id the sync gives that folder", () => {
    const r = createProject(path.join(docs, "Pigeon"), "  Summer   charters ", {}, {}, home);
    expect(r).toEqual({ ok: true, id: "folder:summer-charters", folder: path.join(docs, "Pigeon", "Summer charters") });
    expect(fs.readdirSync(path.join(docs, "Pigeon", "Summer charters"))).toEqual([]);
  });
  it("never takes over a folder that's there, or another project's id", () => {
    expect(createProject(path.join(docs, "Pigeon"), "summer charters", {}, {}, home)).toMatchObject({ ok: false, err: expect.stringContaining("already a folder") });
    const known = { "folder:summer-charters": path.join(docs, "Pigeon", "Summer charters") };
    const r = createProject(docs, "Summer Charters", known, { "folder:summer-charters": "Charters 2027" }, home);
    expect(r).toMatchObject({ ok: false, err: expect.stringContaining("“Charters 2027”") });
    expect(fs.existsSync(path.join(docs, "Summer Charters"))).toBe(false);
  });
  it("may have the name of one whose folder has gone", () => {
    expect(createProject(docs, "Test", { "folder:test": path.join(docs, "Pigeon", "gone", "Test") }, {}, home)).toMatchObject({ ok: true, id: "folder:test" });
  });
  it("in any script has an id of its own", () => {
    const a = createProject(docs, "日本語", {}, {}, home);
    const b = createProject(docs, "中文", a.ok ? { [a.id]: a.folder } : {}, {}, home);
    if (!a.ok || !b.ok) throw new Error("not made");
    expect(a.id).toMatch(/^folder:x-[0-9a-f]{10}$/);
    expect(b.id).not.toBe(a.id);
    // The sync engine gives the same folders the same ids.
    expect([a, b].map((x) => `folder:${folderKey(x.folder)}`)).toEqual([a.id, b.id]);
  });
  it("isn't made inside another project's repository", () => {
    repo(path.join(docs, "site"), "https://github.com/me/site.git");
    expect(createProject(path.join(docs, "site"), "New", {}, {}, home)).toMatchObject({ ok: false, err: expect.stringContaining("(site)") });
    expect(fs.existsSync(path.join(docs, "site", "New"))).toBe(false);
  });
  it("refuses names a folder can't have", () => {
    for (const bad of ["", "a/b", "a\\b", "..", ".", "ends.", "what?", "CON", "nul.txt", "x".repeat(81)]) expect(nameProblem(bad), bad).toBeTruthy();
    for (const ok of ["Müşteriler", "Q1 2027", "v1.2", "console"]) expect(nameProblem(ok), ok).toBeNull();
  });
});

describe("a folder opened as a project", () => {
  it("is its repository's project, wherever in it", () => {
    fs.mkdirSync(path.join(docs, "site", "app"), { recursive: true });
    expect(projectFor(path.join(docs, "site"), {}, home)).toMatchObject({ id: "github.com/me/site", other: false });
    // Inside it, or another copy of it: the chat must name the folder.
    expect(projectFor(path.join(docs, "site", "app"), {}, home)).toMatchObject({ id: "github.com/me/site", top: path.join(docs, "site"), other: true });
    repo(path.join(docs, "site-2"), "git@github.com:me/site.git");
    expect(projectFor(path.join(docs, "site-2"), { "github.com/me/site": path.join(docs, "site") }, home)).toMatchObject({ id: "github.com/me/site", other: true });
  });
  it("is here again when the old folder is gone", () => {
    expect(projectFor(path.join(docs, "site"), { "github.com/me/site": path.join(root, "gone") }, home).other).toBe(false);
  });
});

describe("the sidebar", () => {
  const A = "aaaaaaaa-0000-4000-8000-00000000000a";
  const B = "aaaaaaaa-0000-4000-8000-00000000000b";
  const C = "aaaaaaaa-0000-4000-8000-00000000000c";
  const projectsDir = path.join(root, "claude");
  const contract = path.join(docs, "Yacht Contract");
  const downloads = path.join(home, "Downloads");
  const scratch = path.join(root, "elsewhere", "scratch");
  for (const d of [contract, downloads, scratch]) fs.mkdirSync(d, { recursive: true });
  for (const [id, cwd] of [[A, contract], [B, downloads], [C, path.join(root, "not-here")]]) {
    const dir = path.join(projectsDir, cwd.replace(/[^A-Za-z0-9]/g, "-"));
    fs.mkdirSync(dir, { recursive: true });
    const line = (type: string, n: number) => JSON.stringify({ type, uuid: `${id}-${n}`, parentUuid: n ? `${id}-0` : null, isSidechain: false, sessionId: id, timestamp: "2026-12-20T10:00:00.000Z", cwd, promptSource: "typed", message: n ? { role: "assistant", model: "m", content: [{ type: "text", text: "Done." }] } : { role: "user", content: "hello" } });
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${line("user", 0)}\n${line("assistant", 1)}\n`);
  }
  const db = openDb(path.join(root, "index.db"));
  new Indexer(db, { projectsDir, repoDir: path.join(root, "repo"), home, thisMachine: "PC" }).scan();
  afterAll(() => db.close());
  const folders = { "folder:yacht-contract": contract, "folder:downloads": downloads };
  const generic = (p: string) => p === downloads;
  const ctx = (added: string[] = [], names: Record<string, string> = {}, extra: Record<string, string> = {}): QueryContext => ({
    thisMachine: "PC", now: Date.now(), running: new Set(), pending: new Map(),

    projects: projectView({ added, names, folders: { ...folders, ...extra }, generic }),
  });

  it("shows a project before its first chat, first, without other rows changing", () => {
    const c = ctx(["folder:summer-charters"], {}, { "folder:summer-charters": path.join(docs, "Pigeon", "Summer charters") });
    const sb = sidebarData(db, c, [], { ...folders, "folder:summer-charters": path.join(docs, "Pigeon", "Summer charters") });
    expect(sb.projects[0]).toMatchObject({ id: "folder:summer-charters", label: "Summer charters", count: 0, added: true, kind: "folder" });
    expect(listConversations(db, { scope: { kind: "project", id: "folder:summer-charters" }, filter: "all" }, c).counts.all).toBe(0);
  });
  it("gives Downloads a row once it's opened as a project; until then its chats are in no project, and every chat is counted once", () => {
    for (const [added, own] of [[[], false], [["folder:downloads"], true]] as [string[], boolean][]) {
      const c = ctx(added);
      const sb = sidebarData(db, c, [], folders);
      expect(sb.projects.some((p) => p.id === "folder:downloads")).toBe(own);
      expect(sb.projects.find((p) => p.kind === "home")?.count ?? 0).toBe(own ? 1 : 2);
      for (const p of sb.projects) expect(listConversations(db, { scope: { kind: "project", id: p.id }, filter: "all" }, c).counts.all).toBe(p.count);
      expect(sb.projects.reduce((n, p) => n + p.count, 0)).toBe(sb.total);
    }
  });
  it("uses the name you gave, in the list too, and still says which folder it is", () => {
    const c = ctx(["folder:yacht-contract"], { "folder:yacht-contract": "Contracts" });
    const p = sidebarData(db, c, [], folders).projects.find((x) => x.id === "folder:yacht-contract")!;
    expect(p).toMatchObject({ label: "Contracts", count: 1, where: shownPath(contract) });
    expect(listConversations(db, { scope: { kind: "project", id: "folder:yacht-contract" }, filter: "all" }, c).rows[0].projectLabel).toBe("Contracts");
  });
  it("keeps separate projects with the same display name, including one with no chats", () => {
    const c = ctx(["folder:yacht-contract", "folder:design"], { "folder:yacht-contract": "Plan", "folder:design": "Plan" });
    const same = sidebarData(db, c, [], folders).projects.filter((p) => p.label === "Plan");
    expect(same.map((p) => [p.id, p.count])).toEqual([["folder:design", 0], ["folder:yacht-contract", 1]]);
  });
  it("says when a project's folder is gone, or on another PC", () => {
    const c = ctx(["folder:not-here", "github.com/me/away"]);
    const sb = sidebarData(db, c, [], { "folder:not-here": path.join(root, "not-here") });
    expect(sb.projects.find((p) => p.id === "folder:not-here")).toMatchObject({ where: expect.stringMatching(/^Its folder is gone: .*not-here$/) });
    expect(sb.projects.find((p) => p.id === "github.com/me/away")?.where).toMatch(/^Not on this /);
  });
});

it("keeps a chat in its own folder while commands visit a subfolder, a nested clone and an unrelated directory", () => {
  const cwd = path.join(docs, "Studio");
  const scratch = path.join(cwd, "assets", "drafts");
  const clone = path.join(cwd, "example");
  fs.mkdirSync(scratch, { recursive: true });
  repo(clone, "https://example.invalid/design/example.git");
  const id = "bbbbbbbb-0000-4000-8000-000000000001";
  const projectsDir = path.join(root, "changing-cwd");
  const dir = path.join(projectsDir, cwd.replace(/[^a-z0-9]/gi, "-"));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, id + ".jsonl");
  const db = openDb(":memory:");
  try {
    const ix = new Indexer(db, { projectsDir, repoDir: path.join(root, "empty"), home, thisMachine: "PC" });
    const add = (at: string, n: number) => {
      const type = n === 0 ? "user" : "assistant";
      fs.appendFileSync(file, JSON.stringify({ sessionId: id, type, cwd: at, uuid: String(n), parentUuid: n ? String(n - 1) : null,
        message: { role: type, content: n ? [{ type: "text", text: "One more step" }] : "Sketch a garden" } }) + "\n");
      ix.scan();
      expect(db.prepare("SELECT project_id, cwd FROM conversations WHERE id=?").get(id)).toMatchObject({ project_id: "folder:studio", cwd });
    };
    [cwd, scratch, clone, home, cwd].forEach(add);
  } finally {
    db.close();
  }
});

describe("which folders have a row of their own", () => {
  it("those here, but not Downloads, the Desktop, home or temporary ones", () => {
    const at = (p: string) => path.resolve(path.parse(os.homedir()).root, p);
    const v = projectView({ added: [], names: {}, folders: { "folder:work": at("work"), "folder:gone": at("gone"), "folder:downloads": at("downloads"), "folder:tmp": path.join(os.tmpdir(), "tmp"), "github.com/a/b": at("b") }, generic: (p) => p === at("downloads"), exists: (p) => p !== at("gone") });
    expect([...v.own]).toEqual(["folder:work"]);
  });
  it("paths are shown from your own folder on, in full outside it", () => {
    expect(shownPath(path.join(docs, "Pigeon"), home)).toBe(path.join("Documents", "Pigeon"));
    expect(shownPath(home, home)).toBe("Your home folder");
    expect(shownPath(root, home)).toBe(root);
  });
});

describe("the settings that keep them", () => {
  it("take ids and names, and refuse anything else", () => {
    expect(sanitizeSettingsPatch({ projects: ["folder:a"], projectNames: { "folder:a": "A" } }).rejected).toEqual([]);
    expect(sanitizeSettingsPatch({ projects: [1], projectNames: { "folder:a": "" } }).rejected).toEqual(["projects", "projectNames"]);
  });
});
