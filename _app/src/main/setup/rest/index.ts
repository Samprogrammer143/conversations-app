// The rest of your setup (Figma S4c, S4d): MCP servers, skills, commands, Claude's memory and
// plugins, compared between your own PCs. It only ever goes to the sealed store of your own
// (setup/shelf.ts), never to the workspace's repository, which teammates can read.
//
// - Nothing is brought, installed or run before you have seen it in the list and pressed the button.
// - The same name with other settings: this PC keeps its own, until you choose.
// - Every change has the old one kept, and can be undone.
// - Keys are sealed on the way, and never shown, logged or said in an error.

import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { RestCompare, RestDone, RestItem, RestKind, RestLeft, RestNeed, RestUndone, RestView } from "../../../shared/setup-rest";
import { Changes, decide, fingerprint, nextShared, programsIn, readItem, safeName, type Change, type ItemFiles } from "../leftover-items";
import type { Shelf } from "../shelf";
import { claudeServers, readClaude, readCodex, writeClaude, writeCodex, type Put, type Wrote } from "./config-files";
import { compareFiles, joinMemory, memoryBase, memoryDir, readFolder, runnable, whyNot, type MemoryBase } from "./files";
import { installPlugin, isPlugin, readPlugins, removePlugin, type Plugin, type RunClaude } from "./plugins";
import { compareServers, hasKeys, needOf, pick, plainOf, serverPrint, toLocal, whatItDoes, type Def, type Place, type Provider } from "./servers";

export interface RestHost {
  shelf(): Shelf | null;
  /** This PC's name. */
  pc(): string;
  claudeDir: string;
  /** Claude Code's .claude.json for this workspace. */
  claudeJson: string;
  codexDir: string;
  /** Where Pigeon keeps what it needs to remember, and the kept copies. */
  dataDir: string;
  /** This PC's folder of each project. */
  projects(): Record<string, string>;
  projectName(id: string): string;
  place: Place;
  /** A program on this PC, by name. */
  find(program: string): string | null;
  /** Node, where Pigeon can install it. */
  installNode?(): Promise<{ ok: boolean; err?: string }>;
  claude: RunClaude;
  /** The operating system's lock, for kept copies that hold keys. */
  lock?: { seal(text: string): Buffer; open(sealed: Buffer): string };
  log(m: string): void;
  /** Tests don't wait to look at a written file again. */
  settleMs?: number;
}

/** What the store has of one item. Its files are in a kind of their own, so a list doesn't download them all. */
interface Head {
  v: 1;
  kind: RestKind;
  name: string;
  project: string | null;
  now: string;
  before: string[];
  pc: string;
  /** A server's definition, or a plugin. */
  body?: Def | Plugin;
  programs?: string[];
  /** A skill's or command's files that can run something (files.ts runnable), to be said before it's brought. */
  runs?: string[];
}
/** How much a PC still has to send (by its name), so another one knows it hasn't seen all of it. */
interface Sending {
  v: 1;
  left: number;
  at: string;
}
interface Local {
  id: string;
  kind: RestKind;
  name: string;
  project: string | null;
  print: string;
  at?: string;
  files?: ItemFiles;
  body?: Def | Plugin;
}
interface Memory {
  v: 1;
  sharing: boolean;
  /** You turned it off yourself (off from the start isn't that). */
  declined?: boolean;
  /** Each item's version this PC and the others last had in common. Kept for good: the shared list of versions isn't. */
  agreed: Record<string, string>;
  base: Record<string, MemoryBase>;
  off: string[];
  mine: string[];
  seen: Record<string, string>;
}
interface Run {
  v: 1;
  id: string;
  when: string;
  names: string[];
  changes: string | null;
  files: { id: string; at: string }[];
  servers: { id: string; put: string; old: Def | null }[];
  plugins: { id: string; plugin: Plugin; market: boolean }[];
  agreed: Record<string, string | null>;
}
interface Look {
  local: Map<string, Local>;
  /** Here, but can't be read whole: never taken for "not here". */
  blocked: Set<string>;
  heads: Map<string, { head: Head; rev: number }>;
  items: Map<string, { item: RestItem; now: string; here: string | null }>;
  left: RestLeft[];
  offer: Local[];
}

const KINDS: RestKind[] = ["server", "codex-server", "skill", "command", "memory", "plugin"];
const HEADS = "setup";
const SENDING = "setup-sending";
/** What goes up at once: each time is an upload of its own. */
const BATCH = { items: 100, bytes: 20 * 1024 * 1024 };
/** A PC that stopped half way this long ago isn't waited for. */
const SENDING_DAYS = 7;
const isSending = (v: unknown): v is Sending => (v as Sending | null)?.v === 1 && typeof (v as Sending).left === "number" && typeof (v as Sending).at === "string";
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const filesKind = (id: string) => `setup-files-${hash(id).slice(0, 32)}`;
/** Skills and commands go by their name whatever its capitals: one folder on Windows and most Macs. */
export const restId = (kind: RestKind, name: string, project: string | null) => [kind, project ?? "", kind === "skill" || kind === "command" ? name.toLowerCase() : name].map(encodeURIComponent).join("/");
const provider = (k: RestKind): Provider => (k === "codex-server" ? "codex" : "claude");
const isServer = (k: RestKind) => k === "server" || k === "codex-server";
const hasFiles = (k: RestKind) => k === "skill" || k === "command" || k === "memory";
const READY: RestNeed = { state: "ready", text: "Ready to use" };
/** What fits in the store (50 MB as JSON, a third more than the files), with room to spare. */
const FILES_MAX = 35 * 1024 * 1024;
const RUN_DAYS = 30;
const breathe = () => new Promise<void>((r) => setImmediate(r));

function headOf(v: unknown): Head | null {
  const h = v as Head | null;
  if (!h || typeof h !== "object" || h.v !== 1 || !KINDS.includes(h.kind) || typeof h.name !== "string" || !h.name || h.name.length > 300 || typeof h.now !== "string" || typeof h.pc !== "string" || !Array.isArray(h.before)) return null;
  if (h.project !== null && typeof h.project !== "string") return null;
  if ((h.kind === "skill" || h.kind === "command") && (!safeName(h.name) || h.name.includes("/") || h.name.startsWith("."))) return null;
  if (h.kind === "memory" && !h.project) return null;
  // (Nothing but a definition: an approval in it, however it got there, isn't taken.)
  if (isServer(h.kind) && (!isDeepStrictEqual(pick(provider(h.kind), h.body), h.body) || serverPrint(h.body as Def) !== h.now)) return null;
  if (h.kind === "plugin" && !isPlugin(h.body)) return null;
  if (h.runs !== undefined && (!Array.isArray(h.runs) || h.runs.some((f) => typeof f !== "string"))) return null;
  return h;
}

export class RestOfSetup {
  private changes: Changes;
  private memory: Memory;
  private busy: Promise<unknown> = Promise.resolve();
  /** What the list you're looking at says: only that is ever brought. */
  private shown = new Map<string, { now: string; here: string | null }>();

  constructor(private host: RestHost) {
    this.changes = new Changes(path.join(this.dir(), "kept"));
    this.memory = this.load();
  }

  private dir = () => path.join(this.host.dataDir, "setup-rest");
  private load(): Memory {
    const empty: Memory = { v: 1, sharing: false, agreed: {}, base: {}, off: [], mine: [], seen: {} };
    const file = path.join(this.dir(), "state.json");
    try {
      const m = JSON.parse(fs.readFileSync(file, "utf8")) as Memory;
      if (m.v === 1) return { ...empty, ...m };
    } catch (e) {
      // (Damaged: kept aside. Without it everything here only counts as not agreed on, so more is asked, never less.)
      if (fs.existsSync(file)) {
        try {
          fs.renameSync(file, `${file}.unreadable-${Date.now()}`);
        } catch {}
        this.host.log(`what was remembered couldn't be read (${(e as Error).name})`);
      }
    }
    return empty;
  }
  private save() {
    this.put(path.join(this.dir(), "state.json"), Buffer.from(JSON.stringify(this.memory)));
  }
  private put(file: string, body: Buffer) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, body, { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  /** One thing at a time, in the order asked. */
  private turn<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.busy.then(fn, fn);
    this.busy = next.catch(() => {});
    return next;
  }

  // ---------------------------------------------------------- what there is

  private async localItems(): Promise<Pick<Look, "local" | "blocked" | "left">> {
    const { host } = this;
    const out: Pick<Look, "local" | "blocked" | "left"> = { local: new Map(), blocked: new Set(), left: [] };
    const add = (l: Omit<Local, "id">) => {
      const id = restId(l.kind, l.name, l.project);
      out.local.set(id, { ...l, id });
    };
    const cannot = (kind: RestKind, name: string, why: string, project: string | null = null, shownAs = name) => {
      out.blocked.add(restId(kind, name, project));
      out.left.push({ kind, name: shownAs, why });
    };
    const projects = Object.entries(host.projects()).filter(([, f]) => fs.existsSync(f));

    const cfg = readClaude(host.claudeJson);
    if (!cfg) out.left.push({ kind: "server", name: "Claude’s servers", why: "Claude Code’s settings file is damaged." });
    for (const [project, folder] of [[null, null], ...projects] as [string | null, string | null][])
      for (const [name, raw] of Object.entries(cfg ? claudeServers(cfg, folder, host.place.platform) : {})) {
        const def = pick("claude", raw);
        if (!def) cannot("server", name, "Its settings aren’t of a kind Pigeon knows.", project);
        else add({ kind: "server", name, project, ...this.print("claude", def) });
      }
    const codex = readCodex(path.join(host.codexDir, "config.toml"));
    if (!codex) out.left.push({ kind: "codex-server", name: "Codex’s servers", why: "Codex’s settings can’t be read." });
    for (const [name, raw] of Object.entries(codex ?? {})) {
      const def = pick("codex", raw);
      if ((raw as { enabled?: unknown } | null)?.enabled === false) out.blocked.add(restId("codex-server", name, null));
      else if (!def) cannot("codex-server", name, "Its settings aren’t of a kind Pigeon knows.");
      else add({ kind: "codex-server", name, project: null, ...this.print("codex", def) });
    }
    await breathe();
    for (const kind of ["skill", "command"] as const) {
      const r = readFolder(path.join(host.claudeDir, `${kind}s`), kind);
      for (const f of r.found) add({ kind, name: f.name, project: null, at: f.at, files: f.files, print: fingerprint(f.files, f.at) });
      for (const l of r.left) cannot(kind, l.name, l.why, null, l.name.replace(/\.md$/i, ""));
      await breathe();
    }
    for (const [project, folder] of projects) {
      const at = memoryDir(host.claudeDir, folder);
      if (!at) continue;
      try {
        const files = readItem(at);
        if (files && Object.keys(files).length) add({ kind: "memory", name: "memory", project, at, files, print: fingerprint(files) });
      } catch (e) {
        cannot("memory", "memory", whyNot(e), project, `Claude’s memory of ${host.projectName(project)}`);
      }
      await breathe();
    }
    const plugins = readPlugins(host.claudeDir);
    for (const p of plugins.found) add({ kind: "plugin", name: p.name, project: null, body: p, print: hash(JSON.stringify([p.name, p.source.address])) });
    for (const l of plugins.left) out.left.push({ kind: "plugin", ...l });
    return out;
  }
  private print(p: Provider, def: Def): { body: Def; print: string } {
    const body = plainOf(p, def, this.host.place);
    return { body, print: serverPrint(body) };
  }

  private async look(shelf: Shelf): Promise<Look> {
    const { host, memory } = this;
    const l: Look = { ...(await this.localItems()), heads: new Map(), items: new Map(), offer: [] };
    const projects = host.projects();
    const newer: string[] = [];
    for (const [id, e] of await shelf.read(HEADS)) {
      const head = headOf(e.value);
      if (head && restId(head.kind, head.name, head.project) === id) l.heads.set(id, { head, rev: e.rev });
      else newer.push(id);
    }
    if (newer.length) l.left.push({ kind: "server", name: newer.length === 1 ? "One item" : `${newer.length} items`, why: "Another PC has a newer Pigeon. Update this one." });
    for (const [id, { head }] of l.heads) {
      if (l.blocked.has(id)) continue;
      const here = l.local.get(id) ?? null;
      const agreed = memory.agreed[id] ?? null;
      const folder = head.project ? projects[head.project] : null;
      if (head.project && (!folder || !fs.existsSync(folder))) {
        l.left.push({ kind: head.kind, name: this.label(head), why: "It comes when that project is on this PC." });
        continue;
      }
      let d = decide(here?.print ?? null, head, agreed);
      if (here && here.print === head.now) {
        if (agreed !== head.now) this.agree(id, head.now, here.files);
        continue;
      }
      const kept = memory.mine.includes(id) && !!here;
      if (d === "offer" && !kept) {
        l.offer.push(here!);
        continue;
      }
      if (kept) d = "ask";
      const change: RestItem["change"] = !here ? "new" : d === "update" ? "update" : head.kind === "memory" && !kept ? "join" : "different";
      let need = READY;
      if (isServer(head.kind)) {
        const local = toLocal(provider(head.kind), head.body as Def, host.place);
        if ("why" in local) {
          l.left.push({ kind: head.kind, name: head.name, why: local.why });
          continue;
        }
        need = needOf(local.def, host.place, host.find, host.place.platform === "darwin" ? "Mac" : "PC", !!host.installNode);
      }
      if (head.kind === "memory" && !memoryDir(host.claudeDir, folder!)) {
        l.left.push({ kind: "memory", name: this.label(head), why: "Its folder’s name is too long." });
        continue;
      }
      const item: RestItem = {
        id,
        kind: head.kind,
        name: head.kind === "plugin" ? head.name.split("@")[0] : head.kind === "command" ? head.name.replace(/\.md$/i, "") : head.name,
        project: head.project ? host.projectName(head.project) : null,
        change,
        from: head.pc,
        what: isServer(head.kind) ? whatItDoes(head.body as Def) : head.kind === "plugin" ? `From ${(head.body as Plugin).source.address.replace(/^https:\/\//, "").replace(/\.git(#|$)/, "$1")}` : null,
        need,
        keys: isServer(head.kind) && hasKeys(head.body as Def),
        programs: head.runs ?? [],
        // Removed here since they agreed: you did that on purpose, so it doesn't come back by itself.
        off: !here && (memory.off.includes(id) || agreed !== null),
        kept,
        fresh: memory.seen[id] !== head.now,
      };
      l.items.set(id, { item, now: head.now, here: here?.print ?? null });
    }
    for (const here of l.local.values()) if (!l.heads.has(here.id)) l.offer.push(here);
    l.offer = l.offer.filter((x) => {
      if (Object.values(x.files ?? {}).reduce((n, b) => n + b.length, 0) <= FILES_MAX) return true;
      l.left.push({ kind: x.kind, name: this.label(x), why: "It’s too big to go to your other PCs." });
      return false;
    });
    return l;
  }
  private label = (h: { kind: RestKind; name: string; project: string | null }) => (h.kind === "memory" ? `Claude’s memory of ${this.host.projectName(h.project!)}` : h.kind === "plugin" ? h.name.split("@")[0] : h.kind === "command" ? h.name.replace(/\.md$/i, "") : h.name);
  private agree(id: string, print: string, files?: ItemFiles) {
    this.memory.agreed[id] = print;
    if (id.startsWith("memory/") && files) this.memory.base[id] = memoryBase(files);
  }

  /** The store, when it can be used. (What goes wrong in it is said by its kind only.) */
  private async open(): Promise<{ shelf: Shelf } | { state: Exclude<RestView["state"], "ready"> }> {
    const shelf = this.host.shelf();
    if (!shelf) return { state: "none" };
    try {
      const state = await shelf.state();
      return state === "ready" ? { shelf } : { state };
    } catch {
      return { state: "failed" };
    }
  }

  /** The list for the screen. From then on, what is in it can be brought. */
  compare = (): Promise<RestView> => this.turn(() => this.view());
  private async view(): Promise<RestView> {
    const none: RestView = { state: "none", items: [], left: [], here: [], sharing: this.memory.sharing, more: null, undo: this.lastRun() };
    const o = await this.open();
    if ("state" in o) return { ...none, state: o.state };
    let l: Look;
    let more: string | null = null;
    try {
      // (Asked first: what arrives in between is then only said to be coming still.)
      for (const [pc, e] of await o.shelf.read(SENDING)) if (pc !== this.host.pc() && isSending(e.value) && e.value.left > 0 && Date.now() - Date.parse(e.value.at) < SENDING_DAYS * 86_400_000) more = pc;
      l = await this.look(o.shelf);
    } catch (e) {
      this.host.log(`the list couldn't be made (${(e as Error).name})`);
      return { ...none, state: "failed" };
    }
    this.shown = new Map([...l.items].map(([id, x]) => [id, { now: x.now, here: x.here }]));
    for (const [id, x] of l.items) this.memory.seen[id] = x.now;
    this.save();
    const order = (k: RestKind) => KINDS.indexOf(k);
    return {
      ...none,
      state: "ready",
      items: [...l.items.values()].map((x) => x.item).sort((a, b) => order(a.kind) - order(b.kind) || a.name.localeCompare(b.name)),
      left: l.left,
      here: l.offer.map((x) => ({ id: x.id, kind: x.kind, name: this.label(x), project: x.project ? this.host.projectName(x.project) : null })),
      more,
      undo: this.lastRun(),
    };
  }

  // ---------------------------------------------------------- bringing

  bring = (ids: string[]): Promise<RestDone> => this.turn(() => this.take(ids, false));

  private async take(ids: string[], replace: boolean): Promise<RestDone> {
    const { host, memory } = this;
    const out: RestDone = { ok: true, done: [], failed: [] };
    const o = await this.open();
    if ("state" in o) return { ...out, ok: false, err: "Your other PCs’ things can’t be reached right now. Try again in a moment." };
    let l: Look;
    try {
      l = await this.look(o.shelf);
    } catch {
      return { ...out, ok: false, err: "Your other PCs’ things can’t be reached right now. Try again in a moment." };
    }
    const chosen: { id: string; head: Head; item: RestItem }[] = [];
    const fail = (id: string, name: string, why: string) => out.failed.push({ id, name, why });
    for (const id of new Set(ids)) {
      const x = l.items.get(id);
      const seen = this.shown.get(id);
      // Only what you've seen in the list, as it was there. (One that is the same here by now is done.)
      if (!x || !seen) {
        if (seen && l.heads.get(id)?.head.now !== l.local.get(id)?.print) fail(id, this.label(l.heads.get(id)?.head ?? { kind: "server", name: "One item", project: null }), "It isn’t there any more.");
        continue;
      }
      if (x.item.change === "different" && !replace) continue;
      if (x.now !== seen.now) fail(id, x.item.name, "It changed on the other PC meanwhile. Look at it again.");
      else if (x.here !== seen.here && x.item.change !== "join") fail(id, x.item.name, "It changed on this PC meanwhile. Look at it again.");
      else chosen.push({ id, head: l.heads.get(id)!.head, item: x.item });
    }
    const run: Run = { v: 1, id: `${Date.now()}-${randomUUID().slice(0, 8)}`, when: new Date().toISOString(), names: [], changes: null, files: [], servers: [], plugins: [], agreed: {} };
    const done = (c: (typeof chosen)[number], need = c.item.need, files?: ItemFiles) => {
      run.agreed[c.id] ??= memory.agreed[c.id] ?? null;
      run.names.push(c.item.name);
      this.agree(c.id, c.head.now, files);
      memory.off = memory.off.filter((x) => x !== c.id);
      memory.mine = memory.mine.filter((x) => x !== c.id);
      out.done.push({ id: c.id, kind: c.item.kind, name: c.item.name, change: c.item.change, need });
    };

    await this.takeFiles(chosen.filter((c) => hasFiles(c.head.kind)), l, o.shelf, run, done, fail);
    await this.takeServers(chosen.filter((c) => isServer(c.head.kind)), l, run, done, fail);
    for (const c of chosen.filter((x) => x.head.kind === "plugin")) {
      const r = await installPlugin(c.head.body as Plugin, host.claudeDir, host.claude);
      if (r.why) {
        fail(c.id, c.item.name, r.why);
        continue;
      }
      run.plugins.push({ id: c.id, plugin: c.head.body as Plugin, market: r.added });
      this.saveRun(run);
      done(c);
    }
    if (out.done.length) this.saveRun(run);
    this.save();
    out.ok = !out.failed.length;
    host.log(`${out.done.length} brought, ${out.failed.length} not`);
    return out;
  }

  private async takeFiles(chosen: { id: string; head: Head; item: RestItem }[], l: Look, shelf: Shelf, run: Run, done: (c: { id: string; head: Head; item: RestItem }, need?: RestNeed, files?: ItemFiles) => void, fail: (id: string, name: string, why: string) => void) {
    const { host } = this;
    let list: { c: (typeof chosen)[number]; change: Change; theirs: ItemFiles }[] = [];
    for (const c of chosen) {
      const theirs = await this.files(shelf, c.id, c.head);
      if (!theirs) {
        fail(c.id, c.item.name, "Its files haven’t all arrived yet. Try again in a moment.");
        continue;
      }
      const at = c.head.kind === "memory" ? memoryDir(host.claudeDir, host.projects()[c.head.project!])! : (l.local.get(c.id)?.at ?? path.join(host.claudeDir, `${c.head.kind}s`, c.head.name));
      const here = l.local.get(c.id);
      const files = c.item.change === "join" ? joinMemory(here!.files!, theirs, this.memory.base[c.id] ?? null, c.head.pc).files : theirs;
      list.push({ c, theirs, change: { at, files, expect: here ? fingerprint(here.files!, at) : null, programs: c.head.programs } });
    }
    // One that is being written to right now is left out, and the rest still comes.
    while (list.length) {
      const r = this.changes.apply(list.map((x) => x.change));
      if (r.ok) {
        run.changes = r.id;
        run.files = list.map((x) => ({ id: x.c.id, at: x.change.at }));
        for (const x of list) done(x.c, undefined, x.theirs);
        this.saveRun(run);
        return;
      }
      const bad = r.changed ? list.find((x) => x.change.at === r.changed) : null;
      if (!bad) {
        host.log("files couldn't be put in place");
        for (const x of list) fail(x.c.id, x.c.item.name, /already changing/.test(r.err) ? r.err : "It couldn’t be put in its place. It may be open in another program.");
        return;
      }
      fail(bad.c.id, bad.c.item.name, "It was changed at that moment. Try again.");
      list = list.filter((x) => x !== bad);
    }
  }
  /** An item's files from the store: only whole, and only the ones its fingerprint is of. */
  private async files(shelf: Shelf, id: string, head: Head): Promise<ItemFiles | null> {
    try {
      const v = (await shelf.read(filesKind(id))).get("files")?.value as { v?: number; files?: Record<string, string> } | undefined;
      if (v?.v !== 1 || !v.files || typeof v.files !== "object") return null;
      const files: ItemFiles = Object.fromEntries(Object.entries(v.files).map(([n, b]) => [n, Buffer.from(String(b), "base64")]));
      return Object.keys(files).every(safeName) && fingerprint(files, head.kind === "command" ? head.name : "") === head.now ? files : null;
    } catch {
      return null;
    }
  }

  private async takeServers(chosen: { id: string; head: Head; item: RestItem }[], l: Look, run: Run, done: (c: { id: string; head: Head; item: RestItem }, need?: RestNeed) => void, fail: (id: string, name: string, why: string) => void) {
    const { host } = this;
    if (!chosen.length) return;
    let nodeErr: string | null = null;
    if (chosen.some((c) => c.item.need.state === "install") && host.installNode) {
      const r = await host.installNode().catch(() => ({ ok: false, err: undefined }));
      if (!r.ok) nodeErr = r.err ?? "Node.js didn’t install.";
    }
    for (const p of ["claude", "codex"] as const) {
      const mine = chosen.filter((c) => provider(c.head.kind) === p);
      if (!mine.length) continue;
      const puts = mine.map((c) => {
        const local = toLocal(p, c.head.body as Def, host.place) as { def: Def };
        const old = l.local.has(c.id) ? this.raw(c.head) : null;
        run.servers.push({ id: c.id, put: c.head.now, old });
        return { name: c.head.name, scope: c.head.project ? host.projects()[c.head.project] : null, def: local.def };
      });
      // Written down first: cut off right after, it can still be undone.
      this.saveRun(run);
      const r = await this.write(p, puts, run.id);
      for (const c of mine) {
        if (!r.ok) {
          run.servers = run.servers.filter((s) => s.id !== c.id);
          fail(c.id, c.item.name, r.err);
          continue;
        }
        const now = needOf((toLocal(p, c.head.body as Def, host.place) as { def: Def }).def, host.place, host.find, host.place.platform === "darwin" ? "Mac" : "PC", !!host.installNode);
        done(c, nodeErr && now.state === "install" ? { state: "get", text: `Needs Node.js. ${nodeErr}`, url: "https://nodejs.org/en/download" } : now);
      }
    }
  }
  /** A server's definition as it's written here. */
  private raw(h: { kind: RestKind; name: string; project: string | null }): Def | null {
    const { host } = this;
    const all = h.kind === "server" ? claudeServers(readClaude(host.claudeJson) ?? {}, h.project ? (host.projects()[h.project] ?? "") : null, host.place.platform) : (readCodex(path.join(host.codexDir, "config.toml")) ?? {});
    return Object.prototype.hasOwnProperty.call(all, h.name) ? pick(provider(h.kind), all[h.name]) : null;
  }
  private write(p: Provider, puts: Put[], run: string): Promise<Wrote> {
    const { host } = this;
    const backup = (was: Buffer) => this.put(path.join(this.dir(), "runs", `${run}.${p}.was`), this.seal(was.toString("utf8")));
    return p === "claude" ? writeClaude(host.claudeJson, puts, { backup, platform: host.place.platform, settleMs: host.settleMs }) : writeCodex(path.join(host.codexDir, "config.toml"), puts, { backup, settleMs: host.settleMs });
  }

  // ---------------------------------------------------------- choosing

  /** Not on this PC: remembered, whatever changes in them. */
  keepOff = (ids: string[], off = true): Promise<void> =>
    this.turn(async () => {
      const set = new Set(this.memory.off);
      for (const id of ids) if (off) set.add(id);
      else {
        set.delete(id);
        // (Removed here once: wanted again.)
        delete this.memory.agreed[id];
      }
      this.memory.off = [...set];
      this.save();
    });

  /** Both side by side, for Compare. */
  different = (id: string): Promise<RestCompare | null> =>
    this.turn(async () => {
      const o = await this.open();
      if ("state" in o) return null;
      try {
        const l = await this.look(o.shelf);
        const x = l.items.get(id);
        const head = l.heads.get(id)?.head;
        const here = l.local.get(id);
        if (!x || !head) return null;
        const theirs = hasFiles(head.kind) ? await this.files(o.shelf, id, head) : null;
        if (hasFiles(head.kind) && !theirs) return null;
        this.shown.set(id, { now: x.now, here: x.here });
        const lines = isServer(head.kind) ? compareServers((here?.body as Def) ?? null, head.body as Def) : head.kind === "plugin" ? [{ label: "Marketplace", here: (here?.body as Plugin | undefined)?.source.address ?? null, there: (head.body as Plugin).source.address, same: false }] : compareFiles(here?.files ?? {}, theirs!);
        return { id, kind: head.kind, name: x.item.name, from: head.pc, lines };
      } catch {
        return null;
      }
    });

  /** "mine": this PC keeps its own, and isn't asked again. "theirs": the other one replaces it (this one is kept, and it can be undone). */
  choose = (id: string, which: "mine" | "theirs"): Promise<RestDone> =>
    this.turn(async () => {
      if (which === "theirs") {
        if (id.startsWith("plugin/")) return { ok: false, done: [], failed: [], err: "Change its marketplace with /plugin." };
        return this.take([id], true);
      }
      if (!this.memory.mine.includes(id)) this.memory.mine.push(id);
      this.save();
      return { ok: true, done: [], failed: [] };
    });

  // ---------------------------------------------------------- to the other PCs

  /** Whether this PC's go to your other ones. Off until you turn it on. */
  sharing = () => this.memory.sharing;
  /** You turned it off yourself. */
  declined = () => this.memory.declined === true;

  share = (on: boolean): Promise<{ sent: number; err?: string }> => {
    this.memory.sharing = on;
    this.memory.declined = !on;
    this.save();
    return on ? this.offerNew() : Promise.resolve({ sent: 0 });
  };

  /**
   * To be called now and then: what is new or changed here goes to the store (when sharing is on),
   * and what is new there is given, to be offered. Nothing is brought by it.
   */
  offerNew = (): Promise<{ sent: number; fresh: RestItem[]; err?: string }> =>
    this.turn(async () => {
      const o = await this.open();
      if ("state" in o) return { sent: 0, fresh: [] };
      const sent = new Set<string>();
      const { memory, host } = this;
      try {
        for (let round = 0; ; round++) {
          const l = await this.look(o.shelf);
          const fresh = [...l.items.values()].map((x) => x.item).filter((i) => i.fresh && !i.off && !i.kept && i.change !== "different");
          const go = memory.sharing ? l.offer.filter((x) => !sent.has(x.id) && !memory.off.includes(x.id) && !memory.mine.includes(x.id)) : [];
          this.save();
          const said = (await o.shelf.read(SENDING)).get(host.pc());
          const pending = isSending(said?.value) && said.value.left > 0;
          // (Begun before, and nothing of it is left to send: the others needn't wait for more.)
          if (!go.length) {
            if (pending) await o.shelf.write([{ kind: SENDING, id: host.pc(), value: { v: 1, left: 0, at: new Date().toISOString() }, expect: said!.rev }]);
            return { sent: sent.size, fresh };
          }
          if (round >= 4) return { sent: sent.size, fresh, err: "Some of it couldn’t be sent. It’s tried again later." };
          let saidRev = said?.rev ?? 0;
          let open = pending;
          while (go.length) {
            const batch: Local[] = [];
            for (let size = 0; go.length && batch.length < BATCH.items; batch.push(go.shift()!)) {
              size += Object.values(go[0].files ?? {}).reduce((n, b) => n + b.length, 0);
              if (batch.length && size > BATCH.bytes) break;
            }
            const changes: Parameters<Shelf["write"]>[0] = [];
            for (const x of batch) {
              const was = l.heads.get(x.id);
              const s = nextShared(was?.head ?? null, x.print);
              const value: Head = { v: 1, kind: x.kind, name: x.name, project: x.project, now: x.print, before: s.before, pc: host.pc(), ...(x.body ? { body: x.body } : {}) };
              if (x.files) {
                // Windows can't say which files are programs: what a Mac said of them stays.
                const programs = [...new Set([...programsIn(x.at!), ...(process.platform === "win32" ? (was?.head.programs ?? []).filter((f) => f in x.files!) : [])])];
                if (programs.length) value.programs = programs;
                const runs = x.kind === "memory" ? [] : [...new Set([...runnable(x.files, x.name), ...programs.map((f) => f || x.name)])].sort();
                if (runs.length) value.runs = runs;
                const files = { v: 1, files: Object.fromEntries(Object.entries(x.files).map(([n, b]) => [n, b.toString("base64")])) };
                const rev = was ? ((await o.shelf.read(filesKind(x.id))).get("files")?.rev ?? 0) : 0;
                changes.push({ kind: filesKind(x.id), id: "files", value: files, expect: rev });
              }
              changes.push({ kind: HEADS, id: x.id, value, expect: was?.rev ?? 0 });
            }
            // How much is still to come goes up with it, so a part never looks like all of it.
            const says = go.length > 0 || open;
            if (says) changes.push({ kind: SENDING, id: host.pc(), value: { v: 1, left: go.length, at: new Date().toISOString() }, expect: saidRev });
            const r = await o.shelf.write(changes);
            // (Another PC wrote one of them at the same moment: all of it is looked at again.)
            if (!r.ok) {
              if (r.conflict?.length) break;
              return { sent: sent.size, fresh, err: "Your PCs’ store couldn’t be reached. It’s tried again later." };
            }
            if (says) saidRev++;
            open = go.length > 0;
            for (const x of batch) {
              sent.add(x.id);
              this.agree(x.id, x.print, x.files);
            }
            this.save();
          }
        }
      } catch (e) {
        host.log(`sending stopped (${(e as Error).name})`);
        return { sent: sent.size, fresh: [], err: "Your PCs’ store couldn’t be reached. It’s tried again later." };
      }
    });

  // ---------------------------------------------------------- undoing

  private seal = (text: string): Buffer => (this.host.lock ? this.host.lock.seal(text) : Buffer.from(text, "utf8"));
  private saveRun(r: Run) {
    this.put(path.join(this.dir(), "runs", `${r.id}.run`), this.seal(JSON.stringify(r)));
  }
  private runs(): Run[] {
    let list: string[] = [];
    try {
      list = fs.readdirSync(path.join(this.dir(), "runs")).filter((f) => f.endsWith(".run")).sort().reverse();
    } catch {}
    return list.flatMap((f) => {
      try {
        const b = fs.readFileSync(path.join(this.dir(), "runs", f));
        const r = JSON.parse(this.host.lock ? this.host.lock.open(b) : b.toString("utf8")) as Run;
        return r.v === 1 && Date.now() - Date.parse(r.when) < RUN_DAYS * 86_400_000 ? [r] : [];
      } catch {
        return [];
      }
    });
  }
  private lastRun(): RestView["undo"] {
    const r = this.runs().find((x) => x.files.length || x.servers.length || x.plugins.length);
    return r ? { id: r.id, when: r.when, names: r.names } : null;
  }

  /** The last time things were brought (or `id`'s), taken back. What you've changed since stays, and is named. */
  undo = (id?: string): Promise<RestUndone> =>
    this.turn(async () => {
      const { host, memory } = this;
      const r = this.runs().find((x) => (id ? x.id === id : x.files.length || x.servers.length || x.plugins.length));
      if (!r) return { ok: false, err: "There’s nothing to undo.", left: [] };
      const left: string[] = [];
      const back = new Set<string>();
      if (r.changes && r.files.length) {
        const u = this.changes.undo(r.changes);
        for (const f of r.files) {
          if (u.ok && !u.left.includes(f.at)) back.add(f.id);
          else left.push(this.nameOf(f.id));
        }
      }
      for (const p of ["claude", "codex"] as const) {
        const puts: { id: string; put: Put }[] = [];
        for (const s of r.servers) {
          const [kind, project, name] = s.id.split("/").map(decodeURIComponent) as [RestKind, string, string];
          if (provider(kind) !== p) continue;
          const h = { kind, name, project: project || null };
          const now = this.raw(h);
          if (!now || this.print(p, now).print !== s.put) {
            // (Gone already, where there was none before: nothing left to undo.)
            if (now || s.old) left.push(this.nameOf(s.id));
            else back.add(s.id);
            continue;
          }
          puts.push({ id: s.id, put: { name, scope: h.project ? host.projects()[h.project] : null, def: s.old } });
        }
        if (!puts.length) continue;
        const w = await this.write(p, puts.map((x) => x.put), `${r.id}-undo`);
        for (const x of puts) if (w.ok) back.add(x.id);
        else left.push(this.nameOf(x.id));
      }
      for (const p of r.plugins) {
        if (await removePlugin(p.plugin, host.claudeDir, host.claude, p.market)) back.add(p.id);
        else left.push(this.nameOf(p.id));
      }
      // As before they came: they're offered again, not taken for ones you removed.
      for (const x of back) {
        if (r.agreed[x]) memory.agreed[x] = r.agreed[x]!;
        else delete memory.agreed[x];
        delete memory.base[x];
      }
      this.save();
      this.saveRun({ ...r, files: [], servers: [], plugins: [], changes: null });
      return { ok: true, left };
    });
  private nameOf(id: string): string {
    const [kind, project, name] = id.split("/").map(decodeURIComponent) as [RestKind, string, string];
    return this.label({ kind, name, project: project || null });
  }

  /** At the start: what was cut off is put back, and what was kept for 30 days goes. */
  recover = (): Promise<number> =>
    this.turn(async () => {
      const dir = path.join(this.dir(), "runs");
      try {
        for (const f of fs.readdirSync(dir)) if (Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > RUN_DAYS * 86_400_000) fs.rmSync(path.join(dir, f), { force: true });
      } catch {}
      const n = this.changes.recover();
      if (n) this.host.log(`${n} change(s) cut off half way were put back`);
      return n;
    });
}
