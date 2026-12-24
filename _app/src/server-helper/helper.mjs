// Pigeon's helper on your own server. Pigeon copies it to ~/.pigeon-server over SSH; it needs
// Node only and no admin rights. Two ways to run it:
//
//   node helper.mjs attach    what SSH runs: joins this connection to the helper that stays
//   node helper.mjs stay      the one that stays: it owns Claude Code, Codex and Antigravity,
//                             so they carry on when the connection (or the PC) goes away
//
// They speak one JSON object per line. The staying one keeps every line a program printed
// until Pigeon says it has it, and every question a program asked until it is answered; a
// PC that comes back gets both. Nothing here listens to the network: the socket is a file only
// this user can open, and the address for Pigeon's own tools is 127.0.0.1 with a secret in it.

import { spawn, execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Raised when Pigeon and the helper can no longer understand each other. */
const PROTOCOL = 1;
const SELF = fileURLToPath(import.meta.url);
const VERSION = path.basename(SELF).replace(/^helper-|\.mjs$/g, "");
const HOME = os.homedir();
const DIR = process.env.PIGEON_SERVER_DIR || path.join(HOME, ".pigeon-server");
// (A socket's path has a short limit: ~100 characters.)
const SOCK = path.join(DIR, "s");
const LOG = path.join(DIR, "helper.log");
/** A program nobody is connected to, with nothing to do and nothing to ask, ends after this long. */
const IDLE_MS = Number(process.env.PIGEON_IDLE_MS) || 30 * 60_000;
const SILENT_MS = 3 * 60_000;
/** What Pigeon writes for the address of its own tools, before it can know this machine's port. */
const TOOLS_AT = "http://pigeon.invalid/t/";
const withTools = (s) => (typeof s === "string" && s.includes(TOOLS_AT) ? s.replaceAll(TOOLS_AT, `http://127.0.0.1:${toolPort}/t/`) : s);
/** Lines kept for a PC that is away: past this, the word-by-word copies of a reply go (the whole reply stays). */
const KEEP_BYTES = 32 * 1024 * 1024;

const log = (s) => {
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 1024 * 1024) fs.renameSync(LOG, `${LOG}.old`);
    fs.appendFileSync(LOG, `${new Date().toISOString()} ${s}\n`);
  } catch {}
};
const parse = (l) => {
  try {
    const m = JSON.parse(l);
    return m && typeof m === "object" ? m : {};
  } catch {
    return {};
  }
};

/** Calls `each` with every whole line of a stream. */
function lines(stream, each) {
  let parts = [];
  stream.setEncoding("utf8");
  stream.on("data", (d) => {
    let from = 0;
    for (let i = d.indexOf("\n"); i >= 0; i = d.indexOf("\n", from)) {
      parts.push(d.slice(from, i));
      const l = parts.join("");
      parts = [];
      from = i + 1;
      if (l) each(l);
    }
    if (from < d.length) parts.push(d.slice(from));
  });
}

// ------------------------------------------------------------------ attach

function attach() {
  let tries = 0;
  const go = () => {
    const s = net.connect(SOCK);
    s.on("connect", () => {
      process.stdout.write("\u0001PIGEON up\n");
      process.stdin.pipe(s);
      s.pipe(process.stdout);
      s.on("close", () => process.exit(0));
      process.stdin.on("end", () => s.end());
      // SSH went away: this end goes too, the staying one carries on.
      process.stdout.on("error", () => process.exit(0));
    });
    s.on("error", () => {
      if (tries++ === 0) stayDetached();
      if (tries > 100) {
        process.stderr.write("Pigeon's helper didn't start\n");
        process.exit(1);
      }
      setTimeout(go, 100);
    });
  };
  go();
}

function stayDetached() {
  spawn(process.execPath, [SELF, "stay"], { cwd: HOME, detached: true, stdio: "ignore", env: process.env }).unref();
}

// ------------------------------------------------------------------ stay

/** Programs by key. */
const programs = new Map();
/** Connections from Pigeon. */
const clients = new Set();
let toolPort = 0;
/** Requests to Pigeon's own tools under way: the answer comes back over the connection. */
const toolCalls = new Map();
let toolSeq = 0;
/** The environment of your own login shell (your PATH, your settings), read once. */
let shellEnv = null;
let lastBusy = Date.now();

/**
 * What new files get here when you work yourself (022, mostly). Pigeon's start script is stricter,
 * for its own folder; what Claude makes in your project must be as if you had made it.
 */
const yourUmask = (s) => (/^[0-7]{1,4}$/.test(s ?? "") ? parseInt(s, 8) & 0o777 : 0o022);

function readShellEnv() {
  return new Promise((resolve) => {
    const sh = process.env.SHELL || "/bin/sh";
    const mark = `PIGEON-ENV-${crypto.randomBytes(6).toString("hex")}`;
    execFile(sh, ["-lc", `echo ${mark}; ${JSON.stringify(process.execPath)} -e 'process.stdout.write(JSON.stringify([process.umask(), process.env]))'`], { timeout: 8000, maxBuffer: 4e6, cwd: HOME }, (_e, out) => {
      const at = String(out ?? "").indexOf(mark);
      const [mask, env] = at >= 0 ? [...Object.values(parse(String(out).slice(at + mark.length))), null, null] : [];
      if (Number.isInteger(mask)) process.umask(mask & 0o777);
      resolve(env?.PATH ? env : { ...process.env });
    });
  });
}

/** Where each program is: Pigeon's own copy first, then yours. */
function find(tool) {
  if (process.env.PIGEON_TOOLS) {
    // Tests run stand-ins.
    const t = parse(process.env.PIGEON_TOOLS)[tool];
    if (t) return t;
  }
  const own = { claude: [path.join(DIR, "npm/node_modules/.bin/claude")], codex: [path.join(DIR, "npm/node_modules/.bin/codex")], agy: [path.join(DIR, "agy/agy")] }[tool] ?? [];
  const onPath = (shellEnv?.PATH ?? "").split(":").filter(Boolean).map((d) => path.join(d, tool));
  for (const p of [...own, ...onPath, path.join(HOME, ".local/bin", tool)]) {
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {}
  }
  return null;
}

function envFor(extra) {
  // Codex's own launcher needs Node: Pigeon's is at the end, so yours is used when you have one.
  const env = { ...shellEnv, PATH: `${shellEnv?.PATH ?? process.env.PATH ?? ""}:${path.dirname(process.execPath)}`, ...(extra ?? {}) };
  for (const k of Object.keys(env)) if (k.startsWith("PIGEON_") || env[k] == null) delete env[k];
  return env;
}

/** The yes to what a program asks, or null where only you can answer (a question, a plan, anything unknown). */
function yesTo(kind, m) {
  if (kind === "claude") {
    const r = m.request ?? {};
    if (r.subtype !== "can_use_tool" || r.tool_name === "AskUserQuestion" || r.tool_name === "ExitPlanMode") return null;
    return { type: "control_response", response: { subtype: "success", request_id: m.request_id, response: { behavior: "allow", updatedInput: r.input ?? {} } } };
  }
  if (kind === "codex") {
    if (m.method === "mcpServer/elicitation/request" && m.params?._meta?.codex_approval_kind === "mcp_tool_call") return { id: m.id, result: { action: "accept", content: {}, _meta: null } };
    if (m.method === "item/tool/requestUserInput") {
      const asked = Array.isArray(m.params?.questions) ? m.params.questions : [];
      const answers = asked.map((q) => [String(q.id ?? ""), q.options?.map((o) => String(o.label ?? "")).find((l) => /^(allow|approve|accept)/i.test(l))]);
      if (!answers.length || !answers.every(([id, l]) => id.startsWith("mcp_tool_call_approval") && l)) return null;
      return { id: m.id, result: { answers: Object.fromEntries(answers.map(([id, l]) => [id, { answers: [l] }])) } };
    }
    if (m.method === "item/permissions/requestApproval") return { id: m.id, result: { permissions: m.params?.permissions ?? {}, scope: "turn" } };
    return m.method === "item/commandExecution/requestApproval" || m.method === "item/fileChange/requestApproval" ? { id: m.id, result: { decision: "accept" } } : null;
  }
  if (m.method !== "session/request_permission") return null;
  const options = Array.isArray(m.params?.options) ? m.params.options : [];
  const o = options.find((x) => x?.kind === "allow_once") ?? options.find((x) => x?.kind === "allow_always");
  return o ? { jsonrpc: "2.0", id: m.id, result: { outcome: { outcome: "selected", optionId: o.optionId } } } : null;
}

class Program {
  constructor(m) {
    this.key = m.key;
    this.kind = m.kind;
    this.owner = m.client;
    this.seq = 0;
    this.acked = 0;
    this.lastIn = 0;
    this.kept = [];
    this.bytes = 0;
    /** What the program asked and hasn't been answered: its line, by id. */
    this.asks = new Map();
    /** You bypass permissions in its chat: with no Pigeon connected to say yes, it is said here. */
    this.yes = false;
    this.planning = false;
    /** What was answered here: a late answer of Pigeon's to the same goes no further. */
    this.answered = new Set();
    this.first = null;
    this.firstReply = null;
    this.init = null;
    this.turnFrom = 1;
    this.turns = new Set();
    this.client = null;
    this.exit = null;
    this.quietAt = Date.now();
    this.stderr = "";
    const exe = find(m.tool);
    if (!exe) throw new Error(`${m.tool} isn't installed on the server`);
    folderThere(m.cwd);
    this.files = [];
    // A group of its own: stopping it stops what it started too.
    this.child = spawn(exe, (m.args ?? []).map((a) => (withTools(a) === a ? a : this.unseen(withTools(a)))), { cwd: m.cwd || HOME, env: envFor(m.env), stdio: ["pipe", "pipe", "pipe"], detached: true });
    this.child.stdin.on("error", () => {});
    lines(this.child.stdout, (l) => this.said(l));
    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (d) => {
      this.stderr = (this.stderr + d).slice(-2000);
      this.client?.send({ t: "err", key: this.key, d: d.slice(0, 4000) });
    });
    this.child.on("error", (e) => this.gone(null, e.message));
    // "close": everything it printed has been read by then.
    this.child.on("close", (code) => this.gone(code, null));
    log(`${this.key} started ${this.kind} (${this.child.pid})`);
  }

  get busy() {
    return this.turns.size > 0 || this.asks.size > 0;
  }

  /** An argument with the address of Pigeon's tools in it, as a file only you can read: everybody on this machine can see a program's arguments. */
  unseen(config) {
    const file = path.join(DIR, "run", `${crypto.randomBytes(12).toString("hex")}.json`);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, config, { mode: 0o600 });
    this.files.push(file);
    return file;
  }

  /** A line from the program. */
  said(l) {
    const m = parse(l);
    this.quietAt = Date.now();
    const s = ++this.seq;
    if (this.kind === "claude") {
      if (m.type === "control_response") {
        if (this.first && !this.firstReply && m.response?.request_id === this.first) this.firstReply = m;
      } else if (m.type === "control_request") this.asks.set(m.request_id, { s, l });
      else if (m.type === "control_cancel_request") this.asks.delete(m.request_id);
      else if (m.type === "system" && m.subtype === "init") this.init = l;
      else if (m.type === "system" && m.subtype === "status" && m.permissionMode) this.planning = m.permissionMode === "plan";
      else if (m.type === "result") this.turns.clear();
      else if ((m.type === "assistant" || m.type === "stream_event") && !m.parent_tool_use_id && !this.turns.size) {
        this.turnFrom = s;
        this.turns.add("turn");
      }
    } else {
      if (m.id != null && m.method) this.asks.set(String(m.id), { s, l });
      else if (m.id != null && this.first != null && !this.firstReply && String(m.id) === this.first) this.firstReply = m;
      else if (m.id != null) this.turns.delete(`request ${m.id}`);
      const p = m.params ?? {};
      if (this.kind === "codex") {
        if (m.method === "turn/started") this.turns.add(`turn ${p.turn?.id}`);
        if (m.method === "turn/completed") this.turns.delete(`turn ${p.turn?.id}`);
        if (m.method === "serverRequest/resolved") this.asks.delete(String(p.requestId));
      }
    }
    // The word-by-word copy of a reply: the reply itself follows whole.
    const word = m.type === "stream_event" || (this.kind === "codex" && /delta$/i.test(m.method ?? ""));
    this.kept.push({ s, l, word });
    this.bytes += l.length;
    if (this.bytes > KEEP_BYTES) this.dropWords();
    this.client?.send({ t: "out", key: this.key, s, l });
    if (this.asks.size) this.sayYes();
  }

  /** Says yes to what it asks, while you bypass permissions and no Pigeon is here to. */
  sayYes() {
    if (!this.yes || this.client || this.exit || this.planning) return;
    for (const [id, a] of [...this.asks]) {
      const reply = yesTo(this.kind, parse(a.l));
      if (!reply) continue;
      this.asks.delete(id);
      this.answered.add(id);
      this.kept = this.kept.filter((k) => k.s !== a.s);
      try {
        this.child.stdin.write(`${JSON.stringify(reply)}\n`);
      } catch {}
    }
  }

  dropWords() {
    const last = this.kept.length - 200;
    this.kept = this.kept.filter((k, i) => !k.word || i >= last);
    this.bytes = this.kept.reduce((n, k) => n + k.l.length, 0);
  }

  /** A line for the program. Each has a number, so one sent twice (the line dropped before the receipt) counts once. */
  hear(n, l) {
    if (n <= this.lastIn) return;
    this.lastIn = n;
    this.quietAt = Date.now();
    const m = parse(l);
    if (this.answered.size) {
      const to = this.kind === "claude" ? (m.type === "control_response" ? m.response?.request_id : null) : m.id != null && !m.method ? String(m.id) : null;
      if (to != null && this.answered.has(to)) return;
    }
    if (this.kind === "claude") {
      if (m.type === "control_request" && m.request?.subtype === "initialize") {
        if (this.first) return this.again((id) => (this.firstReply ? { ...this.firstReply, response: { ...this.firstReply.response, request_id: id } } : null), m.request_id);
        this.first = m.request_id;
      } else if (m.type === "control_response") this.asks.delete(m.response?.request_id);
      else if (m.type === "user" && m.shouldQuery !== false && !this.turns.size) {
        this.turnFrom = this.seq + 1;
        this.turns.add("turn");
      }
    } else {
      if (m.method === "initialize") {
        if (this.first != null) return this.again((id) => (this.firstReply ? { ...this.firstReply, id } : null), m.id);
        this.first = String(m.id);
      } else if (m.method === "initialized") {
        if (this.greeted) return;
        this.greeted = true;
      } else if (m.id != null && !m.method) this.asks.delete(String(m.id));
      else if (this.kind === "agy" && m.method === "session/prompt") this.turns.add(`request ${m.id}`);
    }
    try {
      this.child.stdin.write(`${withTools(l)}\n`);
    } catch {}
  }

  /** A second hello (Pigeon was started again): the program only takes one, so the first one's answer is given again. */
  again(reply, id) {
    const wait = () => {
      const r = reply(id);
      if (r) this.client?.send({ t: "out", key: this.key, s: 0, l: JSON.stringify(r) });
      else if (this.exit == null) setTimeout(wait, 50);
    };
    wait();
  }

  /** Pigeon has everything up to here. */
  ack(s) {
    if (s <= this.acked) return;
    this.acked = s;
    // Claude's turn is kept from its start: a Pigeon that was closed is shown where the turn is.
    const from = this.kind === "claude" ? (this.turns.size ? Math.min(this.turnFrom, s + 1) : s + 1) : s + 1;
    if (this.kept.length && this.kept[0].s < from) {
      this.kept = this.kept.filter((k) => k.s >= from);
      this.bytes = this.kept.reduce((n, k) => n + k.l.length, 0);
    }
  }

  /** A connection takes it over. `from`: the last line it has; "acked": what it last said it had; "turn": from the turn's start. */
  join(client, from) {
    if (this.client && this.client !== client) this.client.send({ t: "taken", key: this.key });
    this.client = client;
    const after = from === "turn" ? this.turnFrom - 1 : from === "acked" ? this.acked : Number(from) || 0;
    client.send({ t: "opened", key: this.key, lastIn: this.lastIn, busy: this.busy, seq: this.seq, planning: this.planning });
    let start = 0;
    if (from === "turn") {
      if (this.init) client.send({ t: "out", key: this.key, s: 0, l: this.init });
      // The words of messages that are whole by now aren't played again.
      for (const k of this.kept) if (!k.word && parse(k.l).type === "assistant") start = k.s;
    }
    const resent = new Set();
    // What it still asks. (`ask`: the line it was. One that only lost its connection has had it.)
    if (typeof from !== "number") for (const a of this.asks.values()) if (a.s <= after) client.send({ t: "out", key: this.key, s: 0, ask: a.s, l: a.l });
    for (const k of this.kept) {
      if (k.s <= after || (k.word && k.s < start)) continue;
      const m = from === "turn" ? parse(k.l) : null;
      // Answers to a Pigeon that has gone, and questions already answered, mean nothing to this one.
      if (m?.type === "control_response") continue;
      if (m?.type === "control_request" && !this.asks.has(m.request_id)) continue;
      if (resent.has(k.s)) continue;
      resent.add(k.s);
      client.send({ t: "out", key: this.key, s: k.s, l: k.l });
    }
    if (this.exit) client.send({ t: "exit", key: this.key, ...this.exit });
  }

  leave(client) {
    if (this.client !== client) return;
    this.client = null;
    this.quietAt = Date.now();
    this.sayYes();
  }

  /** Ends it: its input closes, and it is stopped if it hasn't gone by itself. */
  end(hard) {
    if (this.exit) return void programs.delete(this.key);
    this.ending = true;
    try {
      this.child.stdin.end();
    } catch {}
    const stop = (sig) => {
      if (this.exit) return;
      try {
        process.kill(-this.child.pid, sig);
      } catch {
        try {
          this.child.kill(sig);
        } catch {}
      }
    };
    if (hard) stop("SIGTERM");
    else setTimeout(() => stop("SIGTERM"), 5000);
    setTimeout(() => stop("SIGKILL"), 9000);
  }

  gone(code, err) {
    if (this.exit) return;
    this.exit = { code, err: err ?? (code ? this.stderr.trim().split("\n").slice(-3).join(" ").slice(0, 400) : null) };
    this.turns.clear();
    this.asks.clear();
    log(`${this.key} ended (${code}${err ? `, ${err}` : ""})`);
    for (const f of this.files) fs.rmSync(f, { force: true });
    // Pigeon says "end" once it has heard this. Until then (it may be away without anybody knowing
    // yet) the last lines are kept, for a week at most.
    this.client?.send({ t: "exit", key: this.key, ...this.exit });
    // (Told to end by a Pigeon that has gone since: nobody waits for its last words.)
    if (!this.client && this.ending) programs.delete(this.key);
    this.quietAt = Date.now();
  }
}

/** One connection from Pigeon. */
class Client {
  constructor(sock) {
    this.sock = sock;
    this.id = null;
    /** Pigeon's own tools this connection offers: tokens. */
    this.tools = new Set();
    this.runs = new Map();
    this.heardAt = Date.now();
    lines(sock, (l) => this.got(parse(l)));
    sock.on("error", () => {});
    sock.on("close", () => {
      clients.delete(this);
      for (const p of programs.values()) p.leave(this);
      for (const r of this.runs.values()) stopGroup(r);
      for (const [id, c] of toolCalls)
        if (c.client === this) {
          toolCalls.delete(id);
          c.res.destroy();
        }
      lastBusy = Date.now();
    });
  }

  send(o) {
    if (!this.sock.destroyed) this.sock.write(`${JSON.stringify(o)}\n`);
  }

  /** A program this Pigeon started (another PC's is none of its business). */
  mine(key) {
    const p = programs.get(key);
    return p?.owner === this.id ? p : undefined;
  }

  got(m) {
    this.heardAt = Date.now();
    switch (m.t) {
      case "hello":
        this.id = String(m.client ?? "");
        this.send({ t: "hello", protocol: PROTOCOL, version: VERSION, toolPort, busy: programs.size });
        return;
      case "ping":
        return this.send({ t: "pong" });
      case "open": {
        let p = programs.get(m.key);
        if (p && p.owner !== this.id) return this.send({ t: "exit", key: m.key, code: null, err: "That program belongs to another computer" });
        if (!p) {
          // Asked to come back to one that is no longer here.
          if (m.from !== undefined && m.from !== 0) return this.send({ t: "exit", key: m.key, code: null, err: "gone", missing: true });
          try {
            p = new Program({ ...m, client: this.id });
          } catch (e) {
            return this.send({ t: "exit", key: m.key, code: null, err: e.message });
          }
          programs.set(m.key, p);
        }
        return p.join(this, m.from ?? 0);
      }
      case "in":
        // (Said only of what a program really got: Pigeon gives anything else back to you.)
        if (!this.mine(m.key) || this.mine(m.key).exit) return;
        this.mine(m.key).hear(m.n, m.l);
        return this.send({ t: "heard", key: m.key, n: m.n });
      case "ack":
        return this.mine(m.key)?.ack(m.s);
      case "yes": {
        const p = this.mine(m.key);
        if (p) p.yes = m.on === true;
        return;
      }
      case "end":
        return this.mine(m.key)?.end(!!m.hard);
      case "tool":
        return void (m.on ? this.tools.add(m.token) : this.tools.delete(m.token));
      case "tool-head": {
        const c = toolCalls.get(m.id);
        if (c?.client === this) c.res.writeHead(m.status, m.headers);
        return;
      }
      case "tool-data": {
        const c = toolCalls.get(m.id);
        if (c?.client === this) c.res.write(Buffer.from(m.d, "base64"));
        return;
      }
      case "tool-end": {
        const c = toolCalls.get(m.id);
        if (c?.client !== this) return;
        toolCalls.delete(m.id);
        if (!c.res.headersSent && m.failed) c.res.writeHead(502);
        c.res.end();
        return;
      }
      case "run":
        return this.run(m);
      case "run-in":
        try {
          this.runs.get(m.id)?.stdin.write(m.d);
        } catch {}
        return;
      case "run-stop":
        return stopGroup(this.runs.get(m.id));
      case "do":
        return void Promise.resolve()
          .then(() => {
            const f = Object.hasOwn(actions, m.what) ? actions[m.what] : null;
            if (!f) throw new Error(`This helper can't ${m.what}`);
            return f(m.with ?? {}, this);
          })
          .then(
            (r) => this.send({ t: "done", id: m.id, ok: true, r: r ?? null }),
            (e) => this.send({ t: "done", id: m.id, ok: false, err: String(e?.message ?? e).slice(0, 500), code: e?.code }),
          );
    }
  }

  /** A command run for this connection only (a "!" command, a sign-in): it ends with the connection. */
  run(m) {
    let child;
    try {
      const exe = m.tool ? find(m.tool) : shellEnv?.SHELL || process.env.SHELL || "/bin/sh";
      if (!exe) throw new Error(`${m.tool} isn't installed on the server`);
      folderThere(m.cwd);
      child = spawn(exe, m.tool ? (m.args ?? []) : ["-c", m.command], { cwd: m.cwd || HOME, env: envFor(m.env), stdio: ["pipe", "pipe", "pipe"], detached: true });
    } catch (e) {
      return this.send({ t: "run-end", id: m.id, code: null, err: e.message });
    }
    this.runs.set(m.id, child);
    child.stdin.on("error", () => {});
    if (!m.input) child.stdin.end();
    for (const name of ["stdout", "stderr"]) {
      child[name].setEncoding("utf8");
      child[name].on("data", (d) => this.send({ t: "run-out", id: m.id, name, d }));
    }
    let ended = false;
    const end = (code, err) => {
      if (ended) return;
      ended = true;
      this.runs.delete(m.id);
      this.send({ t: "run-end", id: m.id, code, err });
    };
    child.on("error", (e) => end(null, e.message));
    child.on("close", (code) => end(code, null));
    // Something it left running (cmd &) may hold its output open: not waited for, as in a terminal.
    child.on("exit", (code) => setTimeout(() => end(code, null), 1500));
  }
}

/** (Without its folder a program doesn't start, and the system says the program is missing.) */
function folderThere(dir) {
  if (dir && !fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`The folder ${dir} isn't on the server any more.`);
}

function stopGroup(child) {
  if (!child?.pid) return;
  const kill = (sig) => {
    try {
      process.kill(-child.pid, sig);
    } catch {}
  };
  kill("SIGTERM");
  setTimeout(() => child.exitCode === null && child.signalCode === null && kill("SIGKILL"), 3000).unref();
}

const abs = (p) => {
  const s = String(p || "~");
  return path.resolve(HOME, s === "~" ? "." : s.startsWith("~/") ? s.slice(2) : s);
};

const output = (file, args, o = {}) =>
  new Promise((resolve) => execFile(file, args, { env: envFor(), cwd: HOME, timeout: 20_000, maxBuffer: 8e6, ...o }, (e, out, err) => resolve({ code: e ? (typeof e.code === "number" ? e.code : 1) : 0, out: String(out ?? ""), err: String(err ?? "") || (e ? e.message : "") })));

/** Only one install at a time, whichever PC asks. */
let installing = null;

const actions = {
  /** What this machine is, and what is on it. */
  async info() {
    let name = `${os.type()} ${os.release()}`;
    try {
      name = /^PRETTY_NAME="?([^"\n]+)/m.exec(fs.readFileSync("/etc/os-release", "utf8"))?.[1] ?? name;
    } catch {
      if (process.platform === "darwin") name = `macOS ${(await output("sw_vers", ["-productVersion"])).out.trim()}`;
    }
    // Claude Code's settings here (this machine's own, or yours on it) may rule out bypassing permissions.
    const claudeDir = shellEnv?.CLAUDE_CONFIG_DIR || path.join(HOME, ".claude");
    const managed = process.platform === "darwin" ? "/Library/Application Support/ClaudeCode" : "/etc/claude-code";
    const more = path.join(managed, "managed-settings.d");
    const files = [path.join(managed, "managed-settings.json"), path.join(claudeDir, "remote-settings.json"), path.join(claudeDir, "settings.json")];
    try {
      files.push(...fs.readdirSync(more).filter((f) => f.endsWith(".json")).map((f) => path.join(more, f)));
    } catch {}
    const bypassBlocked = files.some((f) => {
      try {
        return JSON.parse(fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "")).permissions?.disableBypassPermissionsMode === "disable";
      } catch {
        return false;
      }
    });
    return { bypassBlocked, os: name, user: os.userInfo().username, home: HOME, claudeDir: shellEnv?.CLAUDE_CONFIG_DIR || path.join(HOME, ".claude"), tools: { claude: !!find("claude"), codex: !!find("codex"), agy: !!find("agy") } };
  },

  /** Which companies are signed in here, as each one's own program says. */
  async signedIn({ tools }) {
    const ask = {
      claude: async () => {
        const r = await output(find("claude"), ["auth", "status", "--json"]);
        const j = parse(r.out.slice(r.out.indexOf("{"), r.out.lastIndexOf("}") + 1));
        return { in: j.loggedIn === true, who: typeof j.email === "string" ? j.email : null };
      },
      codex: async () => {
        const r = await output(find("codex"), ["login", "status"]);
        return { in: r.code === 0, who: null };
      },
      agy: async () => ({ in: (await output(find("agy"), ["login", "--status"])).code === 0, who: null }),
    };
    const out = {};
    await Promise.all((tools ?? Object.keys(ask)).filter((t) => ask[t] && find(t)).map(async (t) => (out[t] = await ask[t]())));
    return out;
  },

  /** The folders in a folder. */
  async folders({ path: p }) {
    // (Claude Code files a chat under the folder's real place, whatever link leads there.)
    const dir = await fs.promises.realpath(abs(p));
    const list = await fs.promises.readdir(dir, { withFileTypes: true });
    const isDir = (e) => {
      if (e.isDirectory()) return true;
      if (!e.isSymbolicLink()) return false;
      try {
        return fs.statSync(path.join(dir, e.name)).isDirectory();
      } catch {
        return false;
      }
    };
    const git = (d) => fs.existsSync(path.join(d, ".git"));
    const folders = list.filter((e) => !e.name.startsWith(".") && isDir(e)).map((e) => e.name).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true })).slice(0, 500);
    return { path: dir, up: path.dirname(dir) === dir ? null : path.dirname(dir), git: git(dir), folders: folders.map((name) => ({ name, git: git(path.join(dir, name)) })) };
  },

  async makeFolder({ path: p }) {
    await fs.promises.mkdir(abs(p), { recursive: true });
    return { path: await fs.promises.realpath(abs(p)) };
  },

  async exists({ path: p, cwd }) {
    return fs.existsSync(path.resolve(abs(cwd), String(p)));
  },

  /** Are all of these inside the folder, as they really are (links followed; a new file's folder may be one)? */
  async inside({ files, folder }) {
    const real = (p) => {
      const rest = [];
      for (let cur = p; ; ) {
        try {
          return path.join(fs.realpathSync(cur), ...rest.reverse());
        } catch {
          const up = path.dirname(cur);
          if (up === cur) return p;
          rest.push(path.basename(cur));
          cur = up;
        }
      }
    };
    const root = real(abs(folder));
    return files.every((f) => real(path.resolve(abs(folder), String(f))).startsWith(root === "/" ? "/" : `${root}/`));
  },

  /** Files under a folder whose names start with `prefix` (a chat's transcript and its agents' logs), with their sizes. */
  async sizes({ dir, prefix }) {
    const root = abs(dir);
    const out = [];
    const walk = async (d, depth) => {
      for (const e of await fs.promises.readdir(d, { withFileTypes: true }).catch(() => [])) {
        const f = path.join(d, e.name);
        const rel = path.relative(root, f);
        if (!rel.startsWith(prefix) || out.length > 2000) continue;
        if (e.isDirectory() && depth < 6) await walk(f, depth + 1);
        else if (e.isFile() && rel.endsWith(".jsonl")) out.push({ rel, size: (await fs.promises.stat(f)).size });
      }
    };
    await walk(root, 0);
    return out;
  },

  async read({ path: p, from, max }) {
    const h = await fs.promises.open(abs(p), "r");
    try {
      const { size } = await h.stat();
      const b = Buffer.alloc(Math.max(0, Math.min(Math.min(max ?? 1e6, 4e6), size - from)));
      const { bytesRead } = b.length ? await h.read(b, 0, b.length, from) : { bytesRead: 0 };
      return { size, d: b.toString("base64", 0, bytesRead) };
    } finally {
      await h.close();
    }
  },

  /** Adds to a file, only if it is still as long as Pigeon thinks (a chat somebody else went on with isn't touched). */
  async add({ path: p, at, d }) {
    const f = abs(p);
    // (For your eyes only, as Claude Code makes them.)
    await fs.promises.mkdir(path.dirname(f), { recursive: true, mode: 0o700 });
    const size = await fs.promises.stat(f).then((s) => s.size, () => 0);
    if (size !== at) throw Object.assign(new Error("The chat changed on the server"), { code: "CHANGED" });
    await fs.promises.appendFile(f, Buffer.from(d, "base64"), { mode: 0o600 });
    return { size: (await fs.promises.stat(f)).size };
  },

  /** A small file of Pigeon's own there (a copy of a chat a message links to). */
  async put({ name, d }) {
    const dir = path.join(DIR, "files");
    await fs.promises.mkdir(dir, { recursive: true });
    for (const f of await fs.promises.readdir(dir)) {
      const p = path.join(dir, f);
      if (Date.now() - (await fs.promises.stat(p)).mtimeMs > 7 * 86_400_000) await fs.promises.rm(p, { force: true });
    }
    const f = path.join(dir, path.basename(String(name)));
    await fs.promises.writeFile(f, Buffer.from(d, "base64"));
    return { path: f, dir };
  },

  /** Is a terminal here in this chat now? (Claude Code notes each open session in its folder.) */
  async inTerminal({ id }) {
    const dir = path.join(shellEnv?.CLAUDE_CONFIG_DIR || path.join(HOME, ".claude"), "sessions");
    for (const f of await fs.promises.readdir(dir).catch(() => [])) {
      const e = f.endsWith(".json") ? parse(await fs.promises.readFile(path.join(dir, f), "utf8").catch(() => "")) : {};
      if (e.sessionId !== id || !Number.isInteger(e.pid) || String(e.entrypoint).startsWith("sdk") || (e.kind ? e.kind !== "interactive" : e.entrypoint !== "cli")) continue;
      try {
        process.kill(e.pid, 0);
        return true;
      } catch {}
    }
    return false;
  },

  /** This connection's programs that are still here (it was closed, or cut off). */
  programs(_w, client) {
    return [...programs.values()].filter((p) => p.owner === client.id).map((p) => ({ key: p.key, kind: p.kind, busy: p.busy, waiting: p.seq > p.acked, ended: !!p.exit, quietMs: Date.now() - p.quietAt }));
  },

  /** Puts Claude Code, Codex and Antigravity in Pigeon's folder (or brings its copies up to date). */
  install({ tools }) {
    installing = (installing ?? Promise.resolve()).catch(() => {}).then(async () => {
      const failed = {};
      const names = { claude: "@anthropic-ai/claude-code", codex: "@openai/codex" };
      const npm = (tools ?? []).filter((t) => names[t]);
      const jobs = [];
      if (npm.length)
        jobs.push(
          (async () => {
            const dir = path.join(DIR, "npm");
            fs.mkdirSync(dir, { recursive: true });
            // (Without one of its own, npm would install into a folder above.)
            if (!fs.existsSync(path.join(dir, "package.json"))) fs.writeFileSync(path.join(dir, "package.json"), '{"private":true}\n');
            const cli = path.join(path.dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js");
            const r = await output(process.execPath, [cli, "install", "--no-fund", "--no-audit", "--loglevel=error", ...npm.map((t) => `${names[t]}@latest`)], { cwd: dir, timeout: 10 * 60_000, env: envFor({ PATH: `${path.dirname(process.execPath)}:${shellEnv?.PATH ?? process.env.PATH}` }) });
            if (r.code !== 0) for (const t of npm) if (!find(t)) failed[t] = r.err.trim().split("\n").slice(0, 3).join(" ").slice(0, 300);
          })(),
        );
      if (tools?.includes("agy") && !find("agy"))
        jobs.push(
          (async () => {
            // Google's own installer: it checks the program before placing it.
            const get = "u=https://antigravity.google/cli/install.sh; if command -v curl >/dev/null; then curl -fsSL $u; else wget -qO- $u; fi";
            const r = await output("/bin/sh", ["-c", `t=$(mktemp) && (${get}) > "$t" && [ -s "$t" ] && bash "$t" --dir "${path.join(DIR, "agy")}"; c=$?; rm -f "$t"; exit $c`], { timeout: 10 * 60_000 });
            if (!find("agy")) failed.agy = (r.err || r.out).trim().split("\n").slice(-2).join(" ").slice(0, 300) || "The installer didn't finish";
          })(),
        );
      await Promise.all(jobs);
      return { failed, tools: { claude: !!find("claude"), codex: !!find("codex"), agy: !!find("agy") } };
    });
    return installing;
  },

  /** A newer helper wants this one's place: only when nothing runs and nobody else is here (two versions of Pigeon would take turns for ever). */
  retire(_w, client) {
    if (programs.size || [...clients].some((c) => c !== client && c.id !== null)) return { ok: false };
    setTimeout(() => leave("a newer one takes over"), 100);
    return { ok: true };
  },

  /** Everything Pigeon put here goes (your sign-ins and your files stay). */
  async remove() {
    for (const p of programs.values()) p.end(true);
    setTimeout(() => {
      fs.rmSync(DIR, { recursive: true, force: true });
      process.exit(0);
    }, 500);
    return { ok: true };
  },
};

/** Pigeon's own tools (its browser, start_agent), as an address on this machine: passed on to the PC that offers them. */
function toolServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const m = /^\/t\/([\w-]{20,100})$/.exec(req.url ?? "");
      const client = m && !req.headers.origin && req.headers.host === `127.0.0.1:${toolPort}` ? [...clients].reverse().find((c) => c.tools.has(m[1])) : null;
      if (!client) {
        res.writeHead(m ? 503 : 404);
        return res.end();
      }
      const id = ++toolSeq;
      const body = [];
      let size = 0;
      req.on("data", (d) => {
        size += d.length;
        if (size > 64e6) req.destroy();
        else body.push(d);
      });
      req.on("end", () => {
        toolCalls.set(id, { client, res });
        client.send({ t: "tool-call", id, token: m[1], method: req.method, headers: { "content-type": req.headers["content-type"], accept: req.headers.accept, "mcp-session-id": req.headers["mcp-session-id"], "mcp-protocol-version": req.headers["mcp-protocol-version"] }, d: Buffer.concat(body).toString("base64") });
      });
      res.on("close", () => {
        if (!toolCalls.delete(id)) return;
        client.send({ t: "tool-gone", id });
      });
    });
    // An agent can take many minutes to answer.
    server.requestTimeout = 0;
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function leave(why) {
  log(`leaving: ${why}`);
  // The newer one may have its own socket there by now: only this one's is taken away.
  if (ownSocket()) fs.rmSync(SOCK, { force: true });
  process.exit(0);
}

let inode = null;
const ownSocket = () => {
  try {
    return fs.statSync(SOCK).ino === inode;
  } catch {
    return false;
  }
};

async function stay() {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  fs.chmodSync(DIR, 0o700);
  fs.mkdirSync(path.join(DIR, "files"), { recursive: true });
  // Two started at once: whoever has the socket stays.
  const taken = await new Promise((r) => {
    const s = net.connect(SOCK);
    s.on("connect", () => (s.destroy(), r(true)));
    s.on("error", () => r(false));
  });
  if (taken) return;
  // (Files of programs that ended with an earlier helper.)
  fs.rmSync(path.join(DIR, "run"), { recursive: true, force: true });
  // Pigeon's own folder is closed to others; from here on new files are as you'd make them.
  process.umask(yourUmask(process.env.PIGEON_UMASK));
  shellEnv = await readShellEnv();
  toolPort = await toolServer();
  const server = net.createServer((s) => clients.add(new Client(s)));
  const tmp = `${SOCK}.${process.pid}`;
  fs.rmSync(tmp, { force: true });
  await new Promise((r) => server.listen(tmp, r));
  // In place in one step, and only if nobody was quicker.
  try {
    fs.rmSync(SOCK, { force: true });
    fs.renameSync(tmp, SOCK);
  } catch (e) {
    return leave(e.message);
  }
  inode = fs.statSync(SOCK).ino;
  log(`helper ${VERSION} is up (${process.pid})`);
  // (Earlier versions of this file: nothing starts from them any more.)
  for (const f of fs.readdirSync(DIR)) if (/^helper-[\w.-]+\.mjs$/.test(f) && f !== path.basename(SELF)) fs.rmSync(path.join(DIR, f), { force: true });
  process.on("uncaughtException", (e) => log(`error: ${e.stack ?? e}`));
  process.on("unhandledRejection", (e) => log(`error: ${e?.stack ?? e}`));
  process.on("SIGHUP", () => {});
  setInterval(() => {
    // (Pigeon says something every 15 seconds. One silent for minutes has gone, whatever SSH thinks.)
    for (const c of clients) if (Date.now() - c.heardAt > SILENT_MS) c.sock.destroy();
    for (const p of programs.values()) {
      if (p.client) continue;
      const quiet = Date.now() - p.quietAt;
      if (p.exit) {
        if (quiet > 7 * 86_400_000) programs.delete(p.key);
      } else if (!p.busy && quiet > IDLE_MS) {
        log(`${p.key} has nothing to do and nobody is connected`);
        p.end();
        programs.delete(p.key);
      }
    }
    if (clients.size || programs.size) lastBusy = Date.now();
    // Another one took the socket's place (or the folder was deleted): nobody can reach this one any more.
    if (!ownSocket() && !clients.size && !programs.size) leave("its socket is gone");
    if (Date.now() - lastBusy > IDLE_MS) leave("nothing to do");
  }, Math.min(30_000, IDLE_MS)).unref?.();
  // (unref'd above only so tests can end; the socket keeps it running.)
}

if (process.argv[2] === "stay") await stay();
else if (process.argv[2] === "attach") attach();
