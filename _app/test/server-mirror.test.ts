import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { Mirror, standInMark, type Files, type Place } from "../src/main/servers/mirror";

const ID = "11111111-2222-4333-8444-555555555555";
const R = "/home/sam/code/api";
const L = "C:\\Users\\x\\servers\\ab\\api @ cloud";
let root: string, there: string, here: string;
const places = new Map<string, Place>();
/** Runs between two steps of the mirror, as another writer would. */
let between: (() => void) | null = null;

const p = (f: string) => path.join(there, ...f.replace("/srv/", "").split("/"));
const files: Files = {
  async sizes(_dir, prefix) {
    const out: { rel: string; size: number }[] = [];
    const walk = (d: string, rel: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) walk(path.join(d, e.name), r);
        else if (r.startsWith(prefix)) out.push({ rel: r, size: fs.statSync(path.join(d, e.name)).size });
      }
    };
    walk(there, "");
    return out;
  },
  async read(f, from, max) {
    const b = fs.readFileSync(p(f));
    return { size: b.length, d: b.subarray(from, from + max).toString("base64") };
  },
  async add(f, at, d) {
    between?.();
    between = null;
    const now = fs.existsSync(p(f)) ? fs.statSync(p(f)).size : 0;
    if (now !== at) throw Object.assign(new Error("changed"), { code: "CHANGED" });
    fs.appendFileSync(p(f), Buffer.from(d, "base64"));
    return { size: fs.statSync(p(f)).size };
  },
};
const line = (n: string, cwd: string) => `${JSON.stringify({ uuid: n, cwd, text: `é ${n}` })}\n`;
const mirror = () => new Mirror(files, "/srv", here, R, L, ID, { get: (k) => places.get(k), set: (k, v) => void places.set(k, v) });
const rf = () => path.join(there, `${ID}.jsonl`);
const lf = () => path.join(here, `${ID}.jsonl`);
const say = (f: string, cwd: string, ...n: string[]) => (fs.mkdirSync(path.dirname(f), { recursive: true }), fs.appendFileSync(f, n.map((x) => line(x, cwd)).join("")));
const both = (...n: string[]) => {
  expect(fs.readFileSync(rf(), "utf8")).toBe(n.map((x) => line(x, R)).join(""));
  expect(fs.readFileSync(lf(), "utf8")).toBe(n.map((x) => line(x, L)).join(""));
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "mirror-"));
  there = path.join(root, "there");
  here = path.join(root, "here");
  fs.mkdirSync(there);
  places.clear();
  between = null;
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

test("what the server writes comes here, with this side's folder", async () => {
  say(rf(), R, "a", "b");
  await mirror().sync();
  both("a", "b");
  say(rf(), R, "c");
  await mirror().sync();
  both("a", "b", "c");
});

test("a chat begun here goes to the server, and what is added on either side to the other", async () => {
  say(lf(), L, "a", "b");
  await mirror().sync();
  both("a", "b");
  say(rf(), R, "c");
  await mirror().sync();
  say(lf(), L, "d");
  await mirror().sync();
  both("a", "b", "c", "d");
});

test("a line still being written waits until it is whole", async () => {
  say(rf(), R, "a");
  fs.appendFileSync(rf(), '{"uuid":"b"');
  await mirror().sync();
  expect(fs.readFileSync(lf(), "utf8")).toBe(line("a", L));
  fs.appendFileSync(rf(), "}\n");
  await mirror().sync();
  expect(fs.readFileSync(lf(), "utf8")).toBe(`${line("a", L)}{"uuid":"b"}\n`);
});

test("written on both sides at once: nothing is lost or doubled", async () => {
  say(rf(), R, "a");
  await mirror().sync();
  say(lf(), L, "mine");
  say(rf(), R, "theirs");
  await mirror().sync();
  for (const f of [rf(), lf()]) {
    const t = fs.readFileSync(f, "utf8");
    for (const w of ["a", "mine", "theirs"]) expect(t.split(`"uuid":"${w}"`).length - 1).toBe(1);
  }
  await mirror().sync();
  expect(fs.readFileSync(rf(), "utf8").split("\n").length).toBe(4);
});

test("the server grows while a line goes there: refused, and right the next time", async () => {
  say(rf(), R, "a");
  await mirror().sync();
  say(lf(), L, "mine");
  between = () => say(rf(), R, "theirs");
  await mirror().sync().catch(() => {});
  await mirror().sync();
  for (const f of [rf(), lf()]) expect(fs.readFileSync(f, "utf8").match(/"uuid":"(a|mine|theirs)"/g)?.length).toBe(3);
});

test("the place was lost: found again by the server's last line, and what only this side has still goes", async () => {
  say(rf(), R, "a", "b");
  await mirror().sync();
  say(lf(), L, "c");
  places.clear();
  await mirror().sync();
  both("a", "b", "c");
});

test("an older copy put back on the server gets what was said since", async () => {
  say(rf(), R, "a", "b", "c");
  await mirror().sync();
  fs.writeFileSync(rf(), line("a", R));
  await mirror().sync();
  both("a", "b", "c");
});

test("deleted on the server: it goes back there whole; cut short here: it comes back whole", async () => {
  say(rf(), R, "a", "b");
  await mirror().sync();
  fs.rmSync(rf());
  await mirror().sync();
  both("a", "b");
  fs.writeFileSync(lf(), line("a", L));
  await mirror().sync();
  both("a", "b");
});

test("its agents' logs come here, never go there", async () => {
  say(rf(), R, "a");
  const sub = path.join(there, ID, "subagents", "agent-1.jsonl");
  say(sub, R, "x");
  await mirror().sync();
  expect(fs.readFileSync(path.join(here, ID, "subagents", "agent-1.jsonl"), "utf8")).toBe(line("x", L));
  fs.appendFileSync(path.join(here, ID, "subagents", "agent-1.jsonl"), "more\n");
  await mirror().sync();
  expect(fs.readFileSync(sub, "utf8")).toBe(line("x", R));
});

test("a line longer than one piece comes whole", async () => {
  const big = `${JSON.stringify({ uuid: "big", cwd: R, text: "x".repeat(4_500_000) })}\n`;
  say(rf(), R, "a");
  fs.appendFileSync(rf(), big);
  say(rf(), R, "z");
  await mirror().sync();
  expect(fs.readFileSync(lf(), "utf8").split("\n").length).toBe(4);
  expect(fs.readFileSync(lf(), "utf8")).toContain('"uuid":"z"');
});

// ------------------------------------------------ a server that means harm

const hostile = (sizes: unknown, read: unknown = { size: 4, d: Buffer.from("{}\n{").toString("base64") }): Files => ({ ...files, sizes: async () => sizes as never, read: async () => read as never });
const by = (f: Files) => new Mirror(f, "/srv", here, R, L, ID, { get: (k) => places.get(k), set: (k, v) => void places.set(k, v) });
const all = () => (fs.readdirSync(root, { recursive: true }) as string[]).filter((f) => fs.statSync(path.join(root, f)).isFile());

test.each([
  `${ID}/../../out.jsonl`,
  `${ID}/../${ID.replace("1", "2")}.jsonl`,
  `${ID}/a/../../../out.jsonl`,
  `${ID}/..\\..\\out.jsonl`,
  `${ID}/C:/out.jsonl`,
  `${ID}/x.jsonl:stream`,
  `${ID}//out.jsonl`,
  `${ID}/./out.jsonl`,
  `${ID}/run.cmd`,
  `${ID}/nul.jsonl`,
  `${ID}/a.jsonl/`,
  `/etc/out.jsonl`,
  `../out.jsonl`,
  `${ID}.jsonl\u0000`,
])("a path from the server that leads elsewhere is never written: %j", async (rel) => {
  await by(hostile([{ rel, size: 3 }])).sync().catch(() => {});
  expect(all()).toEqual([]);
});

test.each([[{ rel: `${ID}.jsonl` }], "x", null, [null], [{ rel: 5, size: 5 }], [{ rel: `${ID}.jsonl`, size: -1 }], [{ rel: `${ID}.jsonl`, size: 1.5 }], [{ rel: `${ID}.jsonl`, size: 1e15 }]])("nonsense for the list writes nothing: %j", async (sizes) => {
  await by(hostile(sizes)).sync().catch(() => {});
  expect(all()).toEqual([]);
});

test.each([null, {}, { size: 3 }, { size: "3", d: 5 }, { size: 1e15, d: "" }, { size: 3, d: { length: 9 } }, { size: 3, d: Buffer.alloc(5_000_000).toString("base64") }])("nonsense for a file writes nothing", async (read) => {
  await by(hostile([{ rel: `${ID}.jsonl`, size: 3 }], read)).sync().catch(() => {});
  expect(all()).toEqual([]);
});

test("a folder here that is a link elsewhere isn't written through", async () => {
  const out = path.join(root, "out");
  fs.mkdirSync(out);
  fs.mkdirSync(here);
  fs.symlinkSync(out, path.join(here, ID), "junction");
  await by(hostile([{ rel: `${ID}/agent.jsonl`, size: 3 }])).sync().catch(() => {});
  expect(fs.readdirSync(out)).toEqual([]);
});

test("a chat id that is a path is refused", () => {
  for (const id of ["../../x", "a/b", "a\\b", "", "..", "C:x"]) expect(() => new Mirror(files, "/srv", here, R, L, id, { get: () => undefined, set: () => {} })).toThrow();
});

// ------------------------------------------------ a receipt that never came

/** What went there arrived, the word of it didn't. */
const lossy = (after = 0): Files => ({
  ...files,
  async add(f, at, d) {
    const r = await files.add(f, at, d);
    if (after-- > 0) return r;
    throw new Error("The connection to the server was lost");
  },
});
const drop = (f: Files) => new Mirror(f, "/srv", here, R, L, ID, { get: (k) => places.get(k), set: (k, v) => void places.set(k, v) }).sync().catch(() => {});

test("the receipt of what went there was lost: it is there once, and here once", async () => {
  say(lf(), L, "a", "b");
  await drop(lossy());
  await mirror().sync();
  both("a", "b");
  say(lf(), L, "c");
  await drop(lossy());
  say(rf(), R, "d");
  say(lf(), L, "e");
  await mirror().sync();
  await mirror().sync();
  const [r, l] = [rf(), lf()].map((f) => fs.readFileSync(f, "utf8"));
  for (const w of ["a", "b", "c", "d", "e"]) for (const t of [r, l]) expect(t.split(`"uuid":"${w}"`).length - 1, w).toBe(1);
});

test("lost between two pieces of a long one: carried on from there", async () => {
  say(lf(), L, "a");
  await mirror().sync();
  fs.appendFileSync(lf(), `${JSON.stringify({ uuid: "long", cwd: L, text: "x".repeat(5_000_000) })}\n`);
  await drop(lossy(1));
  await mirror().sync();
  expect(fs.readFileSync(rf(), "utf8").split('"uuid":"long"').length - 1).toBe(1);
  expect(fs.readFileSync(lf(), "utf8").split('"uuid":"long"').length - 1).toBe(1);
  expect(fs.readFileSync(rf(), "utf8").trim().split("\n").map((x) => JSON.parse(x).uuid)).toEqual(["a", "long"]);
});

test("the app went before it noted how far it was: nothing twice", async () => {
  say(rf(), R, "a");
  await mirror().sync();
  const old = new Map(places);
  say(rf(), R, "b");
  await mirror().sync();
  places.clear();
  for (const [k, v] of old) places.set(k, v);
  await mirror().sync();
  both("a", "b");
});

test("cut anywhere, over and over: both sides end the same, each line once", async () => {
  let seed = 7;
  const chance = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const flaky: Files = {
    sizes: async (...a) => { if (!chance(6)) throw new Error("lost"); return files.sizes(...a); },
    read: async (...a) => { if (!chance(6)) throw new Error("lost"); return files.read(...a); },
    add: async (...a) => { if (!chance(4)) throw new Error("lost"); const r = await files.add(...a); if (!chance(3)) throw new Error("lost"); return r; },
  };
  const said: string[] = [];
  for (let i = 0; i < 150; i++) {
    const n = `n${i}`;
    said.push(n);
    if (chance(2)) say(rf(), R, n);
    else say(lf(), L, n);
    await drop(flaky);
  }
  await mirror().sync();
  await mirror().sync();
  const ids = [rf(), lf()].map((f) => fs.readFileSync(f, "utf8").trim().split("\n").map((x) => JSON.parse(x).uuid as string));
  for (const x of ids) expect([...x].sort()).toEqual([...said].sort());
});

// ------------------------------------------------ the same server on two PCs, synced through GitHub

const mark = standInMark(R);
const PC1 = `C:\\Users\\one\\AppData\\Local\\Conversations\\servers\\aaaaaaaa\\${mark}\\api @ cloud`;
const PC2 = `/Users/two/Library/Application Support/Conversations/servers/bbbbbbbb/${mark}/api @ box`;
const pc = (n: string, cwd: string) => {
  const dir = path.join(root, n);
  const at = new Map<string, Place>();
  fs.mkdirSync(dir, { recursive: true });
  return { file: path.join(dir, `${ID}.jsonl`), forget: () => at.clear(), sync: () => new Mirror(files, "/srv", dir, R, cwd, ID, { get: (k) => at.get(k), set: (k, v) => void at.set(k, v) }).sync() };
};
const ids = (f: string) => fs.readFileSync(f, "utf8").trim().split("\n").map((x) => JSON.parse(x).uuid as string);
const cwds = (f: string) => new Set(fs.readFileSync(f, "utf8").trim().split("\n").map((x) => JSON.parse(x).cwd as string));

test("a chat that came from GitHub with another PC's folders is the same chat: nothing twice, on any side", async () => {
  const [a, b] = [pc("one", PC1), pc("two", PC2)];
  say(rf(), R, "1", "2");
  say(rf(), `${R}/packages/web`, "3");
  await a.sync();
  // GitHub's copy: PC one's folders, and one line redacted.
  fs.writeFileSync(b.file, fs.readFileSync(a.file, "utf8").replace("é 2", "[redacted]"));
  await b.sync();
  for (const f of [rf(), a.file, b.file]) expect(ids(f)).toEqual(["1", "2", "3"]);
  expect(fs.readFileSync(rf(), "utf8")).not.toContain("redacted");
  // Both go on, and what PC one got comes to PC two from GitHub before the server is asked.
  say(rf(), R, "4", "5");
  await a.sync();
  fs.appendFileSync(b.file, fs.readFileSync(a.file, "utf8").split("\n").slice(3).join("\n"));
  say(rf(), R, "6");
  await b.sync();
  await a.sync();
  for (const f of [rf(), a.file, b.file]) expect(ids(f)).toEqual(["1", "2", "3", "4", "5", "6"]);
  expect([...cwds(rf())]).toEqual([R, `${R}/packages/web`]);
});

test("what only the other PC has gets this server's folder on its way there", async () => {
  const b = pc("two", PC2);
  say(rf(), R, "1");
  await b.sync();
  say(b.file, `${PC1}\\src`, "2");
  await b.sync();
  expect(ids(rf())).toEqual(["1", "2"]);
  expect([...cwds(rf())]).toEqual([R, `${R}/src`]);
});

test("a PC set up again gets its chats from GitHub: the server's copy stays as it was", async () => {
  const a = pc("one", PC1);
  say(rf(), R, "1", "2", "3");
  await a.sync();
  const was = fs.readFileSync(rf(), "utf8");
  fs.writeFileSync(a.file, fs.readFileSync(a.file, "utf8").split("\n").reverse().filter(Boolean).join("\n") + "\n");
  a.forget();
  await a.sync();
  expect(fs.readFileSync(rf(), "utf8")).toBe(was);
  expect(ids(a.file).sort()).toEqual(["1", "2", "3"]);
});

test("a line that only mentions another's id isn't taken for it", async () => {
  say(lf(), L, "1");
  fs.appendFileSync(lf(), `${JSON.stringify({ uuid: "2", cwd: L, note: { uuid: "3" } })}\n`);
  await mirror().sync();
  say(lf(), L, "3");
  await mirror().sync();
  expect(ids(rf())).toEqual(["1", "2", "3"]);
});
