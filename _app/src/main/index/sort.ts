// "Where should these chats go?" (Figma P3): Pigeon's best guess for chats that aren't in a project.
// All of it is worked out on this PC, in the index's worker, from what the index has: no model is
// asked and nothing is sent anywhere. The bar is high: a chat it isn't sure of stays where it is.
//
//  1. Files: the chat changed files in a project's folder, and nearly only in that one's.
//  2. Likeness: its words are those of one project's chats, clearly more than any other's.
//  3. A theme: several of the rest are about one thing no project is about; that would be a new one.

import type { DatabaseSync } from "node:sqlite";
import type { SortGroup, TranscriptItem } from "../../shared/types";

export interface SortProject {
  id: string;
  label: string;
  /** Its folder on this PC. */
  folder: string | null;
  /** The same under anyone's own folder (a chat from another PC). */
  place: string[] | null;
}
export interface SortAsk {
  projects: SortProject[];
  /** Those to sort, newest first. `private`: kept on this PC. */
  chats: { id: string; title: string; private?: boolean }[];
  /** Chats that have a project already: what its chats are like. */
  sorted: { id: string; projectId: string; title: string }[];
}
export interface ChatFacts {
  id: string;
  title: string;
  /** Files it changed, as it named them. */
  files: string[];
  /** What you wrote in it. */
  words: string;
  /** Kept on this PC: no new project is made or named from it, as that name goes to every PC. */
  private?: boolean;
}

// ------------------------------------------------------------------ files

const plain = (p: string) => p.replace(/[\\/]+/g, "/").replace(/\/+$/, "").toLowerCase();
/** A path as it is under its owner's own folder ("c:/users/alex/documents/web" → "documents/web"); null outside one. */
const underHome = (p: string) => p.match(/^(?:[a-z]:\/users|\/(?:users|home))\/[^/]+\/(.+)$/)?.[1] ?? null;

/** Each project's folder as files are compared with it, worked out once for a list. */
const places = new WeakMap<SortProject[], { id: string; folder: string | null; place: string | null }[]>();
function placesOf(projects: SortProject[]) {
  let at = places.get(projects);
  if (!at) places.set(projects, (at = projects.map((p) => ({ id: p.id, folder: p.folder ? plain(p.folder) : null, place: p.place?.length ? plain(p.place.join("/")) : null }))));
  return at;
}

/** The project whose folder a file is in: the innermost. */
export function projectOfFile(file: string, projects: SortProject[]): string | null {
  const f = plain(file);
  if (!f || /(^|\/)\.\.(\/|$)/.test(f)) return null;
  const mine = underHome(f);
  let best: { id: string; len: number } | null = null;
  for (const p of placesOf(projects)) {
    for (const [at, dir] of [[f, p.folder], [mine, p.place]] as const) {
      if (!at || !dir || !at.startsWith(`${dir}/`)) continue;
      if (!best || dir.length > best.len) best = { id: p.id, len: dir.length };
    }
  }
  return best?.id ?? null;
}

// (Scratch files and Claude's own notes are no project's.)
const SCRATCH = /\/appdata\/local\/temp\/|^\/(private\/)?(tmp|var\/folders)\/|\/\.claude\//i;

/** The folders a chat changed files in, from its owner's own folder on, the busiest first: ["Documents/Web/shop (12 files)"]. */
export function foldersOf(files: string[]): string[] {
  const count = new Map<string, number>();
  for (const f of new Set(files.map((x) => x.replace(/[\\/]+/g, "/")))) {
    if (SCRATCH.test(f) || !/^([a-z]:)?\//i.test(f)) continue;
    const parts = (f.match(/^(?:[a-z]:\/users|\/(?:users|home))\/[^/]+\/(.+)$/i)?.[1] ?? f).split("/").slice(0, -1);
    if (parts.length) count.set(parts.slice(0, 4).join("/"), (count.get(parts.slice(0, 4).join("/")) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([d, n]) => `${d.slice(0, 120)} (${n} ${n === 1 ? "file" : "files"})`);
}

/** The project a chat worked in, by the files it changed: at least three in four of them all, or it isn't clear. */
export function projectByFiles(files: string[], projects: SortProject[]): string | null {
  const count = new Map<string, number>();
  const all = new Set(files.map(plain).filter((f) => f && !SCRATCH.test(f)));
  for (const f of all) {
    const id = projectOfFile(f, projects);
    if (id) count.set(id, (count.get(id) ?? 0) + 1);
  }
  const [top] = [...count].sort((a, b) => b[1] - a[1]);
  return top && top[1] / all.size >= 0.75 ? top[0] : null;
}

// ------------------------------------------------------------------ words

// Words that say nothing of what a chat is about: English's own, and the talk of any chat with a coding assistant.
const COMMON = new Set(
  `the and for you your with that this from have has had not but are was were can could should would will just like get got its it's our out all any one two now new old use used using make made makes how what when where which who why then than them they their there here also only more most some such very into onto over under about after before again still too yes please thanks thank okay want need needs lets let try tried look looks see seen say says said tell show shows give take put way thing things something anything everything nothing really maybe right wrong good better best well much many same other another each every both few first last next back does did done doing being been because while through between without within isn't don't doesn't didn't can't won't i'm i've it'll that's there's what's work works working worked keep going gone come know think sure able instead actually already though whether
  add added adds adding fix fixed fixes fixing change changed changes changing update updated updates updating remove removed delete deleted create created creates creating write written rewrite edit edited check checked checks test tests tested testing run runs running ran build built start started stop open opened close closed find found set sets setup move moved copy help issue issues problem problems error errors bug bugs broken fail fails failed failing file files folder folders code line lines name names list lists page pages text word words button click screen image images picture version step steps part parts question answer read reading send sent today yesterday tomorrow week month year day days time times minute hour claude chatgpt codex gemini pigeon chat chats conversation conversations message messages project projects app apps function component json html css http https www com src index main user users value data info number example`.split(/\s+/),
);

/** A word as it counts, or null for one that says nothing. */
function countedAs(raw: string): string | null {
  let w = raw.replace(/’/g, "'");
  if (COMMON.has(w)) return null;
  w = w.replace(/'s?$/, "");
  if (w.length > 3 && /[^s]s$/.test(w) && !/(us|is|ss)$/.test(w)) w = w.replace(/ies$/, "y").replace(/s$/, "");
  if (w.length < 3 && !/[^\u0000-\u024f]/.test(w)) return null;
  return w.length > 30 || COMMON.has(w) ? null : w;
}
/** (The same words come again and again: each is worked out once.) */
const seenWords = new Map<string, string | null>();
const SEEN_MAX = 50_000;
/** One word, in small letters. */
function counted(raw: string): string | null {
  let w = seenWords.get(raw);
  if (w === undefined) {
    if (seenWords.size >= SEEN_MAX) seenWords.clear();
    seenWords.set(raw, (w = countedAs(raw)));
  }
  return w;
}

/** The words that say what a text is about, plurals as one. */
export function wordsOf(text: string): string[] {
  const out: string[] = [];
  for (const [raw] of text.normalize("NFKC").toLowerCase().matchAll(/\p{L}[\p{L}\p{M}'’]*/gu)) {
    const w = counted(raw);
    if (w) out.push(w);
  }
  return out;
}

type Vector = Map<string, number>;
/** How often each word is in a chat; its title counts three times. */
function counts(c: ChatFacts): Vector {
  const v: Vector = new Map();
  const add = (w: string, n: number) => v.set(w, (v.get(w) ?? 0) + n);
  for (const w of wordsOf(c.title)) add(w, 3);
  for (const w of wordsOf(c.words)) add(w, 1);
  return v;
}
function weighed(v: Vector, idf: (w: string) => number): Vector {
  const out: Vector = new Map();
  let sum = 0;
  for (const [w, n] of v) {
    const x = (1 + Math.log(n)) * idf(w);
    out.set(w, x);
    sum += x * x;
  }
  const len = Math.sqrt(sum) || 1;
  for (const [w, x] of out) out.set(w, x / len);
  return out;
}

/** A chat is like a project's at this much, with this many of the project's own words, and this much more than like the next one's. */
const LIKE = 0.22;
const SHARED_WORDS = 3;
const CLEARLY = 2;
/** A project with fewer chats than this doesn't say enough of what its chats are like. */
const ENOUGH_CHATS = 3;
/** A new project needs this many chats about one thing. */
const THEME_CHATS = 4;
/** The words of a chat that themes are looked for in: those it says most. */
const THEME_WORDS = 60;
/** More new projects than this aren't suggested at once. */
const THEMES_MAX = 50;

/** The groups the chats fall in: by files, by likeness, new themes, and those that stay. */
export function sortChats(chats: ChatFacts[], sorted: (ChatFacts & { projectId: string })[], projects: SortProject[]): SortGroup[] {
  const work = sorting(chats, sorted, projects);
  for (;;) {
    const r = work.next();
    if (r.done) return r.value;
  }
}

/** The same in small steps, so whoever runs it can do something else in between. */
function* sorting(chats: ChatFacts[], sorted: (ChatFacts & { projectId: string })[], projects: SortProject[]): Generator<void, SortGroup[]> {
  const groups: SortGroup[] = [];
  const put = (why: SortGroup["why"], projectId: string | null, c: ChatFacts, more: Partial<SortGroup> = {}) => {
    let g = groups.find((x) => x.why === why && x.projectId === projectId && x.about === more.about);
    if (!g) groups.push((g = { why, projectId, ...more, chats: [] }));
    g.chats.push({ id: c.id, title: c.title });
  };

  const known = new Set(projects.map((p) => p.id));
  const byFiles = new Map<string, string>();
  for (const c of chats) {
    const id = projectByFiles(c.files, projects);
    if (id) byFiles.set(c.id, id);
    yield;
  }

  // What each project's chats are about (those that worked on its files say it too).
  const vectors = new Map<string, Vector>();
  const df = new Map<string, number>();
  for (const c of [...sorted, ...chats]) {
    if (vectors.has(c.id)) continue;
    const v = counts(c);
    vectors.set(c.id, v);
    for (const w of v.keys()) df.set(w, (df.get(w) ?? 0) + 1);
    yield;
  }
  const total = vectors.size;
  const idf = (w: string) => Math.log(1 + total / (df.get(w) ?? 1));
  const members = new Map<string, string[]>();
  const join = (id: string, chat: string) => {
    const list = members.get(id);
    if (list) list.push(chat);
    else members.set(id, [chat]);
  };
  for (const c of sorted) if (known.has(c.projectId)) join(c.projectId, c.id);
  for (const [chat, id] of byFiles) join(id, chat);
  // Which projects say a word, and how much it is theirs.
  const saidIn = new Map<string, { id: string; much: number }[]>();
  const inProjects = new Map<string, number>();
  for (const [id, list] of members) {
    const sum: Vector = new Map();
    const within = new Map<string, number>();
    for (const chat of list) {
      for (const [w, x] of weighed(vectors.get(chat)!, idf)) {
        sum.set(w, (sum.get(w) ?? 0) + x);
        within.set(w, (within.get(w) ?? 0) + 1);
        inProjects.set(w, (inProjects.get(w) ?? 0) + 1);
      }
      yield;
    }
    if (list.length < ENOUGH_CHATS) continue;
    // Only what more than one of its chats says; its name is said by all of them.
    const label = new Set(wordsOf(projects.find((p) => p.id === id)!.label));
    const top = [...sum].filter(([w]) => within.get(w)! > 1 || label.has(w)).sort((a, b) => b[1] - a[1]).slice(0, 80);
    const len = Math.sqrt(top.reduce((n, [, x]) => n + x * x, 0)) || 1;
    for (const [w, x] of top) {
      const by = saidIn.get(w);
      if (by) by.push({ id, much: x / len });
      else saidIn.set(w, [{ id, much: x / len }]);
    }
  }

  const left: ChatFacts[] = [];
  for (const c of chats) {
    yield;
    const file = byFiles.get(c.id);
    if (file) {
      put("files", file, c);
      continue;
    }
    const scores = new Map<string, { id: string; score: number; shared: number }>();
    for (const [w, x] of saidIn.size ? weighed(vectors.get(c.id)!, idf) : [])
      for (const { id, much } of saidIn.get(w) ?? []) {
        const s = scores.get(id);
        if (s) {
          s.score += x * much;
          s.shared++;
        } else scores.set(id, { id, score: x * much, shared: 1 });
      }
    const [one, two] = [...scores.values()].sort((a, b) => b.score - a.score);
    if (one && one.score >= LIKE && one.shared >= SHARED_WORDS && one.score >= CLEARLY * (two?.score ?? 0)) put("like", one.id, c);
    else left.push(c);
  }

  // What several of the rest are about, the biggest theme first.
  const labels = new Set(projects.flatMap((p) => wordsOf(p.label)));
  // Each word is a number here, and each chat the numbers of the words it says most.
  const numbers = new Map<string, number>();
  const said = new Map<ChatFacts, number[]>();
  const has = new Map<string, Set<ChatFacts>>();
  const mostSaid = new Map<ChatFacts, string[]>();
  for (const c of left) {
    if (c.private) continue;
    // (A word only one chat has is shared by none.)
    let words = [...vectors.get(c.id)!].filter(([w]) => df.get(w)! > 1);
    if (words.length > THEME_WORDS) words = words.sort((a, b) => b[1] - a[1] || df.get(b[0])! - df.get(a[0])! || (a[0] < b[0] ? -1 : 1)).slice(0, THEME_WORDS);
    said.set(c, words.map(([w]) => numbers.get(w) ?? (numbers.set(w, numbers.size), numbers.size - 1)));
    const most = words.filter(([, n]) => n >= 2).map(([w]) => w);
    mostSaid.set(c, most);
    for (const w of most) {
      const list = has.get(w);
      if (list) list.add(c);
      else has.set(w, new Set([c]));
    }
    yield;
  }
  for (const [w, list] of has) if (list.size < THEME_CHATS || labels.has(w)) has.delete(w);
  const tally = new Uint32Array(numbers.size);
  /** How many other words at least half of a word's chats share, as long as it has the same chats. */
  const also = new Map<string, number>();
  const taken = new Set<ChatFacts>();
  for (let n = 0; n < THEMES_MAX; n++) {
    let best: { w: string; list: Set<ChatFacts>; also: number } | null = null;
    // The most chats first, so most words are never counted.
    for (const [w, list] of [...has].sort((a, b) => b[1].size - a[1].size)) {
      if (list.size < THEME_CHATS || (best && list.size < best.list.size)) break;
      if ((inProjects.get(w) ?? 0) > list.size * 0.2) continue;
      let k = also.get(w);
      if (k === undefined) {
        also.set(w, (k = alsoShared(numbers.get(w)!, list)));
        yield;
      }
      // (One word in common is chance; chats about one thing share more of it.)
      if (k > 0 && (!best || k > best.also || (k === best.also && w.localeCompare(best.w) < 0))) best = { w, list, also: k };
    }
    if (!best) break;
    const list = left.filter((c) => best.list.has(c));
    const more = { about: shownWord(best.w, list), newName: themeName(best.w, list) };
    for (const c of list) {
      put("theme", null, c, more);
      taken.add(c);
      for (const w of mostSaid.get(c)!) if (has.get(w)?.delete(c)) also.delete(w);
    }
    yield;
  }
  for (const c of left) if (!taken.has(c)) put("unsure", null, c);

  const rank = { files: 0, like: 1, theme: 2, claude: 2, unsure: 3 };
  return groups.sort((a, b) => rank[a.why] - rank[b.why] || b.chats.length - a.chats.length);

  function alsoShared(w: number, list: Set<ChatFacts>): number {
    let shared = 0;
    const enough = Math.ceil(list.size / 2);
    for (const c of list) for (const x of said.get(c)!) if (++tally[x] === enough && x !== w) shared++;
    for (const c of list) for (const x of said.get(c)!) tally[x] = 0;
    return shared;
  }
}

/** A word as most of the chats write it ("tax", "VAT"). */
function shownWord(word: string, list: ChatFacts[]): string {
  const n = new Map<string, number>();
  for (const c of list) for (const m of `${c.title} ${c.words}`.matchAll(/\p{L}[\p{L}\p{M}'’]*/gu)) if (counted(m[0].normalize("NFKC").toLowerCase()) === word) n.set(m[0], (n.get(m[0]) ?? 0) + 1);
  const most = [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? word;
  // (Capitals only when it's written in them: "VAT", not a title's first word.)
  return most.length > 1 && most === most.toUpperCase() && most !== most.toLowerCase() ? most : most.toLowerCase();
}

/** "Tax return": the word, with the one half of the chats have beside it. */
function themeName(word: string, list: ChatFacts[]): string {
  const pairs = new Map<string, number>();
  for (const c of list) {
    const here = new Set<string>();
    for (const part of `${c.title}\n${c.words}`.normalize("NFKC").toLowerCase().split(/[^\p{L}\p{M}'’ ]+/u)) {
      const all = part.split(" ").filter(Boolean);
      for (let i = 0; i + 1 < all.length; i++) {
        const [a, b] = [counted(all[i]), counted(all[i + 1])];
        if (a && b && a !== b && (a === word || b === word)) here.add(`${all[i]} ${all[i + 1]}`);
      }
    }
    for (const p of here) pairs.set(p, (pairs.get(p) ?? 0) + 1);
  }
  const [best] = [...pairs].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const name = best && best[1] >= list.length / 2 ? best[0] : shownWord(word, list);
  return (name.charAt(0).toUpperCase() + name.slice(1)).slice(0, 60);
}

// ------------------------------------------------------------------ what the index has

const EDITS = new Set(["edit", "write"]);
/** What is read of one chat: enough to say what it's about, whatever its length. */
const WORDS_MAX = 6000;

export function factsFrom(db: DatabaseSync) {
  const tools = db.prepare("SELECT json FROM items WHERE conversation_id = ? AND json LIKE '{\"kind\":\"tools\"%'");
  const typed = db.prepare("SELECT f.body FROM fts_rows r JOIN fts f ON f.rowid = r.row WHERE r.conversation_id = ? AND r.row > 0 AND f.role = 'prompt' LIMIT 40");
  return (c: { id: string; title: string; private?: boolean }, withFiles: boolean): ChatFacts => {
    const files = new Set<string>();
    if (withFiles)
      for (const { json } of tools.all(c.id) as { json: string }[]) {
        if (!json.includes('"kind":"edit"') && !json.includes('"kind":"write"')) continue;
        for (const call of (JSON.parse(json) as Extract<TranscriptItem, { kind: "tools" }>).calls) if (EDITS.has(call.kind) && call.detail && !call.denied && !call.isError) files.add(call.detail);
      }
    let words = "";
    for (const { body } of typed.all(c.id) as { body: string }[]) {
      words += `${body}\n`;
      if (words.length > WORDS_MAX) break;
    }
    return { ...c, files: [...files], words: words.slice(0, WORDS_MAX) };
  };
}

/** How long it works at once, in ms: the index's worker has messages to read and lists to update meanwhile. */
const AT_ONCE = 40;

/** The folders each chat changed files in. */
export async function workedFrom(db: DatabaseSync, ids: string[]): Promise<[string, string[]][]> {
  const facts = factsFrom(db);
  const out: [string, string[]][] = [];
  let since = performance.now();
  for (const id of ids) {
    const at = foldersOf(facts({ id, title: "" }, true).files);
    if (at.length) out.push([id, at]);
    if (performance.now() - since < AT_ONCE) continue;
    await new Promise<void>((r) => setImmediate(r));
    since = performance.now();
  }
  return out;
}

/** The whole of it, from the index. At most 60 of a project's chats say what it's like (the newest). */
export async function sortFromIndex(db: DatabaseSync, ask: SortAsk): Promise<SortGroup[]> {
  const facts = factsFrom(db);
  let since = performance.now();
  const giveWay = async () => {
    if (performance.now() - since < AT_ONCE) return;
    await new Promise<void>((r) => setImmediate(r));
    since = performance.now();
  };
  const per = new Map<string, number>();
  const sorted = ask.sorted.filter((c) => {
    const n = (per.get(c.projectId) ?? 0) + 1;
    per.set(c.projectId, n);
    return n <= 60;
  });
  const [mine, theirs]: [ChatFacts[], (ChatFacts & { projectId: string })[]] = [[], []];
  for (const c of ask.chats) {
    mine.push(facts(c, true));
    await giveWay();
  }
  for (const c of sorted) {
    theirs.push({ ...facts(c, false), projectId: c.projectId });
    await giveWay();
  }
  const work = sorting(mine, theirs, ask.projects);
  for (;;) {
    const r = work.next();
    if (r.done) return r.value;
    await giveWay();
  }
}
