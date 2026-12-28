// "Where should these chats go?" (Figma P3): the guesses, and what they never do.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { openDb } from "../src/main/index/db";
import { Indexer } from "../src/main/index/indexer";
import { projectByFiles, projectOfFile, sortChats, sortFromIndex, wordsOf, type ChatFacts, type SortProject } from "../src/main/index/sort";

const web: SortProject = { id: "github.com/me/web", label: "web", folder: "C:\\Users\\Alex\\Documents\\web", place: ["Documents", "web"] };
const api: SortProject = { id: "github.com/me/api", label: "api", folder: null, place: ["Documents", "web", "api"] };
const garden: SortProject = { id: "folder:garden-plans", label: "Garden plans", folder: "D:\\Garden plans", place: null };
const all = [web, api, garden];
let n = 0;
const chat = (title: string, words = "", files: string[] = []): ChatFacts => ({ id: `c${++n}`, title, words, files });
const inside = (projectId: string, c: ChatFacts) => ({ ...c, projectId });
const ids = (cs: ChatFacts[]) => cs.map((c) => c.id);

describe("by the files a chat changed", () => {
  it("knows a project's folder on this PC, on another one, and the inner of two", () => {
    expect(projectOfFile("c:/users/alex/documents/WEB/src/a.ts", all)).toBe(web.id);
    expect(projectOfFile("/Users/sam/Documents/web/src/a.ts", all)).toBe(web.id);
    expect(projectOfFile("C:\\Users\\Sam\\Documents\\web\\api\\main.go", all)).toBe(api.id);
    expect(projectOfFile("D:\\Garden plans\\beds.md", all)).toBe(garden.id);
    for (const no of ["C:\\Users\\Alex\\Documents\\website\\a.ts", "C:\\Users\\Alex\\Documents\\web\\..\\tax\\a.ts", "src/a.ts", ""]) expect(projectOfFile(no, all), no).toBeNull();
  });
  it("only when nearly all of them are there", () => {
    const f = (k: number, dir: string) => Array.from({ length: k }, (_, i) => `${dir}\\f${i}.ts`);
    expect(projectByFiles([...f(3, web.folder!), ...f(1, "C:\\other")], all)).toBe(web.id);
    expect(projectByFiles([...f(2, web.folder!), ...f(1, "C:\\other")], all)).toBeNull();
    expect(projectByFiles([...f(2, web.folder!), ...f(2, "D:\\Garden plans")], all)).toBeNull();
    // Scratch files say nothing either way.
    expect(projectByFiles([...f(1, web.folder!), ...f(5, "C:\\Users\\Alex\\AppData\\Local\\Temp\\x")], all)).toBe(web.id);
    expect(projectByFiles([], all)).toBeNull();
  });
});

const gardenChats = [
  chat("Raised beds for tomatoes", "Which soil do tomatoes need in raised beds, and how much compost?"),
  chat("Compost and soil mix", "Compost, soil and mulch for the raised beds before planting tomatoes"),
  chat("Planting calendar", "When to start planting tomatoes, beans and courgettes, soil temperature, mulch"),
  chat("Mulch for the beds", "How thick should mulch be on the raised beds with tomatoes and beans?"),
].map((c) => inside(garden.id, c));
const webChats = [
  chat("Checkout payment form", "The checkout payment form loses the card number on mobile Safari"),
  chat("Card payment styles", "Checkout payment buttons and card layout on mobile"),
  chat("Mobile checkout", "Checkout on mobile: the payment card overflows"),
].map((c) => inside(web.id, c));

describe("by likeness", () => {
  it("goes to the project whose chats it's like, and stays when it's like none", () => {
    const like = chat("Soil for courgettes", "Would the compost and mulch from the tomatoes work in raised beds for courgettes?");
    const none = chat("Trip to Lisbon", "Flights and a hotel near the river");
    const g = sortChats([like, none], [...gardenChats, ...webChats], all);
    expect(g.find((x) => x.why === "like")).toMatchObject({ projectId: garden.id, chats: [{ id: like.id }] });
    expect(g.find((x) => x.why === "unsure")?.chats.map((c) => c.id)).toEqual([none.id]);
  });
  it("stays when two projects are as like, when one word is all they share, and when a project has too few chats to tell", () => {
    const both = chat("Checkout for tomatoes", "checkout payment card mobile tomatoes compost soil mulch");
    const one = chat("Tomatoes", "tomatoes");
    expect(sortChats([both, one], [...gardenChats, ...webChats], all).map((x) => x.why)).toEqual(["unsure"]);
    const like = chat("Soil for courgettes", "compost and mulch for tomatoes in raised beds");
    expect(sortChats([like], gardenChats.slice(0, 2), all)[0].why).toBe("unsure");
  });
  it("files win over words", () => {
    const c = chat("Compost, soil, mulch", "raised beds tomatoes compost", [`${web.folder}\\a.ts`]);
    expect(sortChats([c], [...gardenChats, ...webChats], all)[0]).toMatchObject({ why: "files", projectId: web.id });
  });
});

describe("a theme no project is about", () => {
  const tax = [
    chat("Tax return 2025", "Which expenses can go on my tax return, and the deadline"),
    chat("Tax return deadline", "Deadline for the tax return when self-employed, with expenses"),
    chat("Expenses for tax", "Home office expenses on the tax return"),
    chat("VAT and tax", "Does the tax return need my VAT receipts and expenses?"),
  ];
  it("would be a new project, named after it", () => {
    const g = sortChats([...tax, chat("Trip to Lisbon", "Flights")], [...gardenChats, ...webChats], all);
    expect(g[0]).toMatchObject({ why: "theme", projectId: null, about: "tax", newName: "Tax return" });
    expect(g[0].chats).toHaveLength(4);
    expect(g[1]).toMatchObject({ why: "unsure" });
  });
  it("is never made or named from private chats, which stay where they are", () => {
    const secret = (c: ChatFacts) => ({ ...c, private: true });
    expect(sortChats(tax.map(secret), [], all).map((g) => g.why)).toEqual(["unsure"]);
    // Three that aren't private are too few, whatever the private one says.
    expect(sortChats([secret(tax[0]), ...tax.slice(1)], [], all).map((g) => g.why)).toEqual(["unsure"]);
    // Nor does a word only private ones have beside it get into the name.
    const divorce = [1, 2, 3, 4, 5].map((k) => secret(chat(`Divorce tax ${k}`, "divorce tax expenses deadline")));
    const g = sortChats([...divorce, ...tax], [], all);
    expect(g[0]).toMatchObject({ why: "theme", newName: "Tax return" });
    expect(ids(g[0].chats as never)).toEqual(ids(tax));
    // One that is like a project's chats, or worked on its files, still goes there.
    expect(sortChats([secret(chat("Compost", "compost and mulch for tomatoes in raised beds"))], gardenChats, all)[0]).toMatchObject({ why: "like", projectId: garden.id });
  });
  it("needs four chats, and more than one word in common", () => {
    expect(sortChats(tax.slice(0, 3), [], all).map((g) => g.why)).toEqual(["unsure"]);
    const chance = ["paint the fence", "guitar chords", "visa for Japan", "bread recipe"].map((t) => chat(`Zebra ${t}`));
    expect(sortChats(chance, [], all).map((g) => g.why)).toEqual(["unsure"]);
  });
});

/** Chats of made-up words: some about one of 40 things, the rest about nothing. */
function many(count: number, words: number): ChatFacts[] {
  let seed = 7;
  const next = (k: number) => (seed = (seed * 48271) % 2147483647) % k;
  const made = (i: number) => `w${[...String(i)].map((d) => "abcdefghij"[+d]).join("")}`;
  return Array.from({ length: count }, (_, i) => {
    const thing = i % 2 ? null : `topic${"abcdefghij"[(i / 2) % 10]}${"abcd"[Math.floor(i / 20) % 4]}`;
    const text = Array.from({ length: words }, () => (thing && !next(20) ? `${thing} ${thing}extra` : made(next(3000))));
    return chat(thing ? `About ${thing}` : "", text.join(" "));
  });
}
it("a thousand long chats, and five thousand, in seconds", () => {
  for (const [count, words] of [[1000, 800], [5000, 150]]) {
    const chats = many(count, words);
    const t0 = performance.now();
    const g = sortChats(chats, [], all);
    const ms = Math.round(performance.now() - t0);
    console.log(`sorted ${count} chats of ${words} words in ${ms} ms`);
    // (Made-up words fall together by chance as well.)
    expect(g.filter((x) => x.about?.startsWith("topic"))).toHaveLength(40);
    expect(g.reduce((k, x) => k + x.chats.length, 0)).toBe(count);
    // (A slow machine gets room; it was minutes.)
    expect(ms).toBeLessThan(10_000);
  }
}, 60_000);

it("every chat is in exactly one group, in order: files, likeness, themes, the rest", () => {
  const chats = [chat("Trip"), chat("Fix", "", [`${web.folder}\\a.ts`]), chat("Soil for courgettes", "compost mulch tomatoes raised beds")];
  const g = sortChats(chats, [...gardenChats, ...webChats], all);
  expect(g.map((x) => x.why)).toEqual(["files", "like", "unsure"]);
  expect(g.flatMap((x) => x.chats.map((c) => c.id)).sort()).toEqual(ids(chats).sort());
});

it("words: plurals as one, the talk of any coding chat left out, any script", () => {
  expect(wordsOf("Please fix the beds and the bed's error, thanks")).toEqual(["bed", "bed"]);
  expect(wordsOf("Müşteri 日本語")).toEqual(["müşteri", "日本語"]);
});

describe("from the index", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sort-chats-"));
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
  it("reads the files a chat changed and what you wrote, for 1200 chats in a few seconds, giving way to other work", async () => {
    const home = "C:\\Users\\alex";
    const projectsDir = path.join(root, "claude");
    const dir = path.join(projectsDir, "C--Users-alex");
    fs.mkdirSync(dir, { recursive: true });
    const uuid = (i: number) => `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, "0")}`;
    const topics = ["Soil and compost for tomatoes in raised beds", "Tax return expenses and the deadline", "Flights and a hotel in Lisbon near the river"];
    for (let i = 0; i < 1200; i++) {
      const id = uuid(i);
      const l = (type: string, k: number, message: unknown) => JSON.stringify({ type, uuid: `${id}-${k}`, parentUuid: k ? `${id}-${k - 1}` : null, isSidechain: false, sessionId: id, timestamp: new Date(Date.UTC(2026, 11, 1, 0, i, k)).toISOString(), cwd: home, promptSource: "typed", message });
      const lines = [l("user", 0, { role: "user", content: `${topics[i % 3]} number ${i}` })];
      if (i % 4 === 0) {
        lines.push(l("assistant", 1, { role: "assistant", model: "m", content: [{ type: "tool_use", id: `t${i}`, name: "Edit", input: { file_path: `${home}\\Documents\\web\\src\\f${i}.ts`, old_string: "a", new_string: "b" } }] }));
        lines.push(l("user", 2, { role: "user", content: [{ type: "tool_result", tool_use_id: `t${i}`, content: "ok" }] }));
      }
      lines.push(l("assistant", 3, { role: "assistant", model: "m", content: [{ type: "text", text: "Done." }] }));
      fs.writeFileSync(path.join(dir, `${id}.jsonl`), lines.join("\n") + "\n");
    }
    const db = openDb(path.join(root, "index.db"));
    new Indexer(db, { projectsDir, repoDir: path.join(root, "repo"), home, thisMachine: "PC" }).scan();
    const rows = db.prepare("SELECT id, title FROM conversations").all() as { id: string; title: string }[];
    expect(rows).toHaveLength(1200);
    const t0 = performance.now();
    let between = 0;
    let going = true;
    const other = () => going && (between++, setImmediate(other));
    setImmediate(other);
    const g = await sortFromIndex(db, { projects: all, chats: rows.map((r) => ({ id: r.id, title: r.title })), sorted: [] });
    const ms = performance.now() - t0;
    going = false;
    if (ms > 200) expect(between).toBeGreaterThan(1);
    expect(g[0]).toMatchObject({ why: "files", projectId: web.id });
    expect(g[0].chats).toHaveLength(300);
    expect(g.reduce((k, x) => k + x.chats.length, 0)).toBe(1200);
    console.log(`sorted 1200 chats in ${Math.round(ms)} ms`);
    expect(ms).toBeLessThan(8000);
    db.close();
  }, 60_000);
});
