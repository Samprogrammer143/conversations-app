// A team's workspace as the index and the lists see it: who started each chat and sent each
// message, whose news counts, each person's own pins, and chats kept private on this PC.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { openDb } from "../src/main/index/db";
import { Indexer } from "../src/main/index/indexer";
import { conversationDetail, itemsPage, listConversations, search, sidebarData, storedEdits, type QueryContext } from "../src/main/index/queries";
import { readDevices } from "../src/main/sync/repo-read";
import { readPrivate, readTeam } from "../src/main/sync/team-read";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "team-index-"));
const projectsDir = path.join(root, "projects");
const syncDir = path.join(root, "sync");
const repoDir = path.join(syncDir, "repo");
const ALEX = "11111111-0000-4000-8000-000000000001";
const MAYA = "11111111-0000-4000-8000-000000000002";
const LEO = "11111111-0000-4000-8000-000000000003";
const chat = (n: number) => `aaaaaaaa-0000-4000-8000-00000000000${n}`;
const MINE = chat(1); // never uploaded
const MAYAS = chat(2); // Maya's, by people.json
const OLD_LEO = chat(3); // uploaded by an engine that didn't know people
const SHARED = chat(4); // mine on GitHub; Maya answered in it
const SECRET = chat(5);

const write = (p: string, v: unknown) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, typeof v === "string" ? v : JSON.stringify(v));
};
type Line = [uuid: string, text: string, ts: string, home: string];
const transcript = (id: string, lines: Line[]) =>
  lines
    .flatMap(([uuid, text, ts, home], i) => [
      { type: "user", uuid: `${uuid}-0000-4000-8000-000000000000`, parentUuid: i ? `${lines[i - 1][0]}-0000-4000-8000-00000000000a` : null, isSidechain: false, sessionId: id, message: { role: "user", content: text }, timestamp: ts, cwd: `C:\\Users\\${home}\\web`, promptSource: "typed" },
      { type: "assistant", uuid: `${uuid}-0000-4000-8000-00000000000a`, parentUuid: `${uuid}-0000-4000-8000-000000000000`, isSidechain: false, sessionId: id, message: { role: "assistant", model: "m", content: [{ type: "text", text: "Done." }] }, timestamp: ts.replace(":00.000", ":30.000"), cwd: `C:\\Users\\${home}\\web` },
    ])
    .map((l) => JSON.stringify(l))
    .join("\n") + "\n";
const at = (m: number) => `2026-12-20T10:${String(m).padStart(2, "0")}:00.000Z`;
const local = (id: string, lines: Line[]) => write(path.join(projectsDir, "-web", `${id}.jsonl`), transcript(id, lines));
const uploaded = (id: string, lines: Line[], machines: string[], people?: unknown) => {
  const dir = path.join(repoDir, "web", id);
  write(path.join(dir, "transcript.jsonl"), transcript(id, lines));
  write(path.join(dir, "meta.json"), { sessionId: id, title: "x", lastMessageAt: lines[lines.length - 1][2].replace(":00.000", ":30.000"), updatedAt: at(50), lastPushedFrom: machines[machines.length - 1], machines: Object.fromEntries(machines.map((m) => [m, { cwd: "C:\\web", lastPushAt: at(50) }])) });
  if (people) write(path.join(dir, "people.json"), people);
};

write(path.join(syncDir, "config.json"), { machine: "Alex PC", person: ALEX, personName: "Alex" });
write(path.join(repoDir, "_shared", "team.json"), { team: true });
for (const [id, name, color] of [[ALEX, "Alex", "blue"], [MAYA, "Maya", "purple"], [LEO, "Leo", "orange"]]) write(path.join(repoDir, "_shared", "people", `${id}.json`), { id, name, color });
for (const [slug, name, person] of [["alex-pc", "Alex PC", ALEX], ["alex-laptop", "Alex Laptop", ALEX], ["studio", "Studio PC", MAYA], ["leo", "Leo PC", LEO]]) write(path.join(repoDir, "_devices", `${slug}.json`), { name, person, engine: 5 });

local(MINE, [["00000001", "Mine alone", at(1), "alex"]]);
uploaded(MAYAS, [["00000002", "Price list", at(2), "alex"]], ["Studio PC"], { v: 1, startedBy: MAYA, sent: { [MAYA]: ["00000002"] } });
uploaded(OLD_LEO, [["00000003", "Old one", at(3), "leo"]], ["Leo PC"]);
const sharedLines: Line[] = [["00000004", "Booking form", at(4), "alex"], ["00000005", "And in German", at(5), "alex"]];
uploaded(SHARED, sharedLines, ["Alex PC", "Studio PC"], { v: 1, startedBy: ALEX, sent: { [ALEX]: ["00000004"], [MAYA]: ["00000005"] } });
local(SHARED, [...sharedLines, ["00000006", "Thanks", at(6), "alex"]]);
local(SECRET, [["00000007", "Salary letter", at(7), "alex"]]);
write(path.join(syncDir, "private.json"), { v: 1, chats: { [SECRET]: { at: at(8), edits: { title: "Hidden title", myPin: true } } } });
const op = (n: number, pc: string, session: string, field: string, value: unknown, person?: string) => JSON.stringify({ hlc: `00000000000000${n}-0000-x`, pc, at: at(9), session, field, value, ...(person ? { person } : {}) });
write(
  path.join(repoDir, "_state", "all.jsonl"),
  [
    op(1, "Studio PC", MAYAS, "pinned", true), // Maya's pin from before pins were personal
    op(2, "Alex PC", OLD_LEO, "pinned", true), // mine, from before
    op(3, "Alex Laptop", SHARED, "myPin", true, ALEX),
    op(4, "Studio PC", MINE, "myPin", true, MAYA), // hers, never mine
    op(5, "Alex PC", OLD_LEO, "follow", true, ALEX),
  ].join("\n"),
);

const db = openDb(path.join(root, "index.db"));
const ix = new Indexer(db, { projectsDir, repoDir, syncDir, home: "C:\\Users\\alex", thisMachine: "Alex PC" });
ix.scan();
afterAll(() => {
  db.close();
  fs.rmSync(root, { recursive: true, force: true });
});
const ctx = (more: Partial<QueryContext> = {}): QueryContext => ({ thisMachine: "Alex PC", now: Date.now(), running: new Set(), pending: new Map(), team: readTeam(repoDir, syncDir), ...more });
const rows = (c = ctx()) => new Map(listConversations(db, { scope: { kind: "all" }, filter: "all" }, c).rows.map((r) => [r.id, r]));
const senders = (id: string, c = ctx()) => itemsPage(db, id, null, 100, c).items.flatMap((i) => (i.kind === "user" ? [i.by?.name ?? null] : []));

describe("a team's workspace", () => {
  it("says who started each chat", () => {
    const r = rows();
    expect([MINE, MAYAS, OLD_LEO, SHARED, SECRET].map((id) => r.get(id)?.starter?.name)).toEqual(["Alex", "Maya", "Leo", "Alex", "Alex"]);
    expect(r.get(MINE)?.starter?.me).toBe(true);
  });

  it("says who sent each message, also where two people's PCs have the same user folder", () => {
    expect(senders(SHARED)).toEqual(["Alex", "Maya", "Alex"]);
    expect(senders(MAYAS)).toEqual(["Maya"]);
    expect(senders(OLD_LEO)).toEqual(["Leo"]);
    expect(senders(MINE)).toEqual(["Alex"]);
  });

  it("keeps the names on a copied chat's messages before it is uploaded", () => {
    const COPY = chat(6);
    const dir = path.join(projectsDir, "-web", `${COPY}.jsonl`);
    const from = (chatId: string, uuid: string) => ({ forkedFrom: { sessionId: chatId, messageUuid: `${uuid}-0000-4000-8000-000000000000` } });
    const lines = transcript(COPY, [["00000061", "Booking form", at(4), "alex"], ["00000062", "And in German", at(5), "alex"], ["00000063", "Mine alone", at(5), "alex"], ["00000064", "New here", at(6), "alex"]]).trim().split("\n").map((l) => JSON.parse(l));
    Object.assign(lines[0], from(SHARED, "00000004"));
    Object.assign(lines[2], from(SHARED, "00000005"));
    Object.assign(lines[4], from(MINE, "00000001"));
    write(dir, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    ix.scan();
    expect(senders(COPY)).toEqual(["Alex", "Maya", "Alex", "Alex"]);
    fs.rmSync(dir);
    ix.scan();
  });

  it("says a reply came from its sender's PC, also with the same user folder", () => {
    const pcs = itemsPage(db, SHARED, null, 100, ctx()).items.flatMap((i) => (i.kind === "user" || i.kind === "meta" ? [i.pc] : []));
    expect(new Set(pcs.slice(2, 4))).toEqual(new Set(["Studio PC"]));
    expect(rows().get(MAYAS)?.lastPc).toBe("Studio PC");
  });

  it("marks a chat live when something here writes it, not when the sync did", () => {
    const c = ctx({ now: Date.now() });
    expect(rows(c).get(MINE)?.live).toBe(true);
    const mtime = Math.floor(fs.statSync(path.join(projectsDir, "-web", `${MINE}.jsonl`)).mtimeMs);
    expect(rows(ctx({ pulledAs: () => mtime })).get(MINE)?.live).toBe(false);
  });

  it("marks news only in your own chats and those you follow", () => {
    const r = rows();
    expect(r.get(MAYAS)?.updated).toBe(false);
    expect(r.get(OLD_LEO)).toMatchObject({ updated: true, followed: true });
    // The last word in it was yours, here.
    expect(r.get(SHARED)?.updated).toBe(false);
    local(SHARED, sharedLines);
    expect(ix.scan().changed).toContain(SHARED);
    expect(rows().get(SHARED)?.updated).toBe(true); // now Maya's is the last, from "your" user folder
  });

  it("keeps each person's pins their own, and yours from before", () => {
    const r = rows();
    expect([MINE, MAYAS, OLD_LEO, SHARED, SECRET].filter((id) => r.get(id)?.pinned)).toEqual([OLD_LEO, SHARED, SECRET]);
    expect(storedEdits(db, SHARED, readTeam(repoDir, syncDir)).pinned).toBe(true);
    expect(storedEdits(db, MAYAS, readTeam(repoDir, syncDir)).pinned).toBe(false);
    // Not a team's any more: the one list, whoever pinned it.
    const solo = { ...readTeam(repoDir, syncDir), on: false };
    expect([storedEdits(db, MAYAS, solo).pinned, storedEdits(db, SHARED, solo).pinned]).toEqual([true, false]);
  });

  it("filters by person, and counts them with their PCs", () => {
    const list = listConversations(db, { scope: { kind: "person", id: MAYA }, filter: "all" }, ctx());
    expect(list.rows.map((x) => x.id)).toEqual([MAYAS]);
    const people = sidebarData(db, ctx(), readDevices(repoDir), {}).people!;
    expect(people.map((p) => [p.name, p.me, p.count])).toEqual([["Alex", true, 3], ["Leo", false, 1], ["Maya", false, 1]]);
    expect(people[0].pcs.sort()).toEqual(["Alex Laptop", "Alex PC"]);
  });

  it("knows a chat of someone else's you haven't written in", () => {
    expect(conversationDetail(db, MAYAS, ctx(), {})).toMatchObject({ theirs: true });
    expect(conversationDetail(db, MAYAS, ctx(), {})?.subtitle).toMatch(/^Started by Maya/);
    expect(conversationDetail(db, SHARED, ctx(), {})?.theirs).toBeUndefined();
  });

  it("shows a private chat here with its own edits, and never to a phone", () => {
    expect(rows().get(SECRET)).toMatchObject({ private: true, title: "Hidden title", pinned: true });
    expect(rows().get(SECRET)?.canHide).toBeUndefined();
    expect(rows().get(MINE)?.canHide).toBe(true);
    expect(rows().get(MAYAS)?.canHide).toBeUndefined();
    const phone = ctx({ noPrivate: true });
    expect(rows(phone).has(SECRET)).toBe(false);
    expect(search(db, "Salary", phone).hits).toEqual([]);
    expect(search(db, "Salary", ctx()).hits.length).toBe(1);
    expect(conversationDetail(db, SECRET, phone, {})).toBeNull();
    expect(itemsPage(db, SECRET, null, 50, phone).items).toEqual([]);
  });

  it("ignores what GitHub still has of a private chat, and hears when one is shared again", () => {
    uploaded(SECRET, [["00000007", "Salary letter", at(7), "alex"], ["00000008", "From elsewhere", at(9), "leo"]], ["Leo PC"]);
    ix.scan();
    expect(senders(SECRET)).toEqual(["Alex"]);
    write(path.join(syncDir, "private.json"), { v: 1, chats: {} });
    expect(ix.scan().changed).toContain(SECRET);
    expect(rows().get(SECRET)?.private).toBeUndefined();
  });

  it("keeps private chats private while their list can't be read", () => {
    write(path.join(syncDir, "private.json"), { v: 1, chats: { [SECRET]: {} } });
    ix.scan();
    write(path.join(syncDir, "private.json"), "{ cut o");
    expect(readPrivate(syncDir)).toBeNull();
    new Indexer(db, { projectsDir, repoDir, syncDir, home: "C:\\Users\\alex", thisMachine: "Alex PC" }).scan();
    expect(rows().get(SECRET)?.private).toBe(true);
    fs.rmSync(path.join(syncDir, "private.json"));
    expect(readPrivate(syncDir)).toEqual({});
  });

  it("shows none of it with one person", () => {
    for (const id of [MAYA, LEO]) fs.rmSync(path.join(repoDir, "_shared", "people", `${id}.json`));
    const r = rows();
    expect([...r.values()].every((x) => x.starter === undefined && x.followed === undefined)).toBe(true);
    expect(senders(SHARED)).toEqual([null, null]);
    expect(sidebarData(db, ctx(), readDevices(repoDir), {}).people).toBeUndefined();
  });
});
