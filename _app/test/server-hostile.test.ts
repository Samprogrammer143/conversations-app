// A server that is broken, or means harm: what it answers must not get anything odd into the app,
// make it hang, or get a secret out of it. And a connection that is cut at any moment.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What "ssh" does here: the test's own server at the other end. */
let onStart: ((c: FakeSsh) => void) | null = null;
vi.mock("../src/main/servers/ssh", async (real) => ({ ...(await real<typeof import("../src/main/servers/ssh")>()), startSsh: () => new FakeSsh() as unknown as ChildProcess }));

import { ServerConnection } from "../src/main/servers/connection";
import { RemoteProcess } from "../src/main/servers/remote-process";
import { foldersOf, infoOf, installedOf, programsOf, putOf, signedInOf } from "../src/main/servers/answers";
import { asksForSecret, knownFile, plainSshError } from "../src/main/servers/ssh";

class FakeSsh extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  heard: Record<string, any>[] = [];
  on_: (m: Record<string, any>) => void = () => {};
  constructor() {
    super();
    let b = "";
    this.stdin.on("data", (d) => setImmediate(() => {
      const l = (b += d).split("\n");
      b = l.pop()!;
      for (const x of l) {
        const m = JSON.parse(x);
        this.heard.push(m);
        if (m.t === "hello") this.say({ t: "hello", protocol: 1, version: "v1", toolPort: 1, busy: 0 });
        else if (m.t === "ping") this.say({ t: "pong" });
        else this.on_(m);
      }
    }));
    setImmediate(() => {
      this.stdout.write("Welcome!\n\u0001PIGEON up\n");
      onStart?.(this);
    });
  }
  say(o: unknown) {
    this.stdout.write(`${typeof o === "string" ? o : JSON.stringify(o)}\n`);
  }
  kill() {
    setImmediate(() => this.emit("close"));
    return true;
  }
}

let dir: string;
const before = process.env.CONVERSATIONS_DATA_DIR;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pigeon-hostile-"));
  process.env.CONVERSATIONS_DATA_DIR = dir;
});
afterEach(() => {
  onStart = null;
  if (before === undefined) delete process.env.CONVERSATIONS_DATA_DIR;
  else process.env.CONVERSATIONS_DATA_DIR = before;
  fs.rmSync(dir, { recursive: true, force: true });
});
const connection = () => new ServerConnection({ client: "me", address: { user: "sam", host: "box", port: null }, auth: "password", keyFile: null, helper: { version: "v1", source: "" }, dir, answer: async () => null });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const NONSENSE = ["{", "null", "5", "[]", '"x"', "{}", '{"t":5}', '{"t":"__proto__"}', '{"t":"out"}', '{"t":"out","key":"p","s":"1","l":{}}', '{"t":"out","key":"p","s":-1}', '{"t":"out","key":"p","s":1,"l":null}', '{"t":"opened","key":"p","lastIn":"x"}', '{"t":"heard","key":"p","n":null}', '{"t":"done","id":99,"ok":true}', '{"t":"run-out","id":7,"d":5}', '{"t":"run-end","id":7}', '{"t":"tool-call"}', '{"t":"tool-call","id":1,"token":"no-such","method":"GET","headers":null,"d":5}', '{"t":"tool-gone","id":{}}', "x".repeat(100_000)];

describe("a server that talks nonsense", () => {
  it("is read past: the connection and the program go on", async () => {
    onStart = (c) => (c.on_ = (m) => m.t === "do" && c.say({ t: "done", id: m.id, ok: true, r: 42 }));
    const conn = connection();
    let ssh!: FakeSsh;
    const start = onStart;
    onStart = (c) => (start!((ssh = c)), undefined);
    await conn.connect();
    const p = conn.program({ key: "p", kind: "codex", tool: "codex", args: [], cwd: "/" });
    p.direct = true;
    const got: unknown[] = [];
    p.on("line", (l) => got.push(l));
    ssh.say({ t: "opened", key: "p", lastIn: 0, busy: false, seq: 0 });
    for (const x of NONSENSE) ssh.say(x);
    ssh.say({ t: "out", key: "p", s: 1, l: "real" });
    expect(await conn.ask("anything", {}, 1500)).toBe(42);
    await wait(20);
    expect(got.filter((x) => typeof x !== "string")).toEqual([]);
    expect(got.at(-1)).toBe("real");
    expect(conn.state).toBe("on");
    conn.stop(false);
  });

  it("can only reach Pigeon's own tools it was given, and only with their own headers", async () => {
    const seen: http.IncomingHttpHeaders[] = [];
    const s = http.createServer((q, r) => (seen.push(q.headers), r.end("ok"))).listen(0, "127.0.0.1");
    await new Promise((r) => s.once("listening", r));
    let ssh!: FakeSsh;
    onStart = (c) => void (ssh = c);
    const conn = connection();
    await conn.connect();
    const url = `http://127.0.0.1:${(s.address() as { port: number }).port}/secret`;
    const { token } = conn.offerTool(url);
    const call = (id: number, t: string) => ssh.say({ t: "tool-call", id, token: t, method: "POST", headers: { accept: "a/b", host: "evil", origin: "https://evil", cookie: "x" }, d: "" });
    call(1, url);
    call(2, "x".repeat(32));
    call(3, token);
    await vi.waitFor(() => expect(ssh.heard.filter((m) => m.t === "tool-end").length).toBe(3));
    expect(ssh.heard.filter((m) => m.t === "tool-end" && m.failed).map((m) => m.id).sort()).toEqual([1, 2]);
    expect(seen.length).toBe(1);
    expect([seen[0].accept, seen[0].origin, seen[0].cookie]).toEqual(["a/b", undefined, undefined]);
    expect(seen[0].host).toMatch(/^127\.0\.0\.1/);
    conn.stop(false);
    s.close();
  });
});

describe("answers that aren't what they should be", () => {
  const bad = [null, 5, "x", [], {}, { home: 5 }, { home: "relative" }, { home: "/a\nb" }, { path: "x" }, { path: {}, folders: 5 }];
  it.each(bad.map((b) => [b]))("%j", (b) => {
    for (const f of [infoOf, foldersOf, putOf]) expect(() => f(b)).toThrow();
    expect(programsOf(b)).toEqual([]);
    expect(signedInOf(b)).toEqual({});
    expect(installedOf(b)).toEqual({ failed: {}, tools: { claude: false, codex: false, agy: false } });
  });
  it("keeps what is right, and only that", () => {
    expect(infoOf({ home: "/home/sam", os: { a: 1 }, user: "sam\u0007", tools: { claude: true, codex: "yes" }, more: 1 })).toEqual({ home: "/home/sam", os: "Linux", user: "sam ", claudeDir: "/home/sam/.claude", tools: { claude: true, codex: false, agy: false }, bypassBlocked: false });
    expect(infoOf({ home: "/home/sam", bypassBlocked: true }).bypassBlocked).toBe(true);
    expect(foldersOf({ path: "/a", folders: [{ name: "ok", git: 1 }, { name: "../x" }, { name: {} }, null, { name: "" }] }).folders).toEqual([{ name: "ok", git: false }]);
    expect(programsOf([{ key: "a-1", busy: true }, { key: "a b" }, { key: 5 }, null]).map((p) => p.key)).toEqual(["a-1"]);
    expect(signedInOf({ claude: { in: true, who: { a: 1 } }, codex: { in: "yes" }, evil: { in: true } })).toEqual({ claude: { in: true, who: null }, codex: { in: false, who: null } });
  });
});

describe("whose question it is", () => {
  const a = { user: "sam", host: "box", port: null };
  const direct = async () => ({ hosts: ["10.0.0.5"], via: false });
  const via = async () => ({ hosts: ["10.0.0.5"], via: true });
  it.each([
    ["sam@box's password:", direct, true],
    ["sam@10.0.0.5's password: ", via, true],
    ["(sam@box) Password:", via, true],
    ["Password:", direct, true],
    ["Password:", via, false],
    ["sam@jump's password:", via, false],
    ["other@box's password:", direct, false],
    ["(me@jump) sam@box's password:", via, false],
    ["(sam@box) Verification code:", direct, false],
    ["The authenticity of host 'box' can't be established. Continue (yes/no)?", direct, false],
  ])("password: %s", async (q, where, is) => expect(await asksForSecret(q, a, "password", where)).toBe(is));
  it.each([
    ["Enter passphrase for key 'C:\\Users\\x\\.ssh\\id_ed25519': ", true],
    ["Enter passphrase for /home/x/.ssh/id_rsa: ", true],
    ["(sam@box) Enter passphrase for key '/x':", false],
    ["(sam@box) Password:", false],
    ["sam@box's password:", false],
  ])("a key's passphrase: %s", async (q, is) => expect(await asksForSecret(q, a, "key", direct)).toBe(is));
});

describe("a server set up again", () => {
  const said = (file: string, name = "[box]:2222") => `@@@@\nWARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!\nOffending ED25519 key in ${file}:12\nHost key for ${name} has changed and you have requested strict checking.\nHost key verification failed.\n`;
  it("says how to take the old one out of your own list", () => {
    expect(plainSshError(said(path.join(os.homedir(), ".ssh", "known_hosts").replace(/\\/g, "/")), "box")).toContain('ssh-keygen -R "[box]:2222"');
    expect(plainSshError(said("/etc/ssh/ssh_known_hosts", "box"), "box")).toContain('ssh-keygen -R "box" -f "/etc/ssh/ssh_known_hosts"');
  });
  it("or out of Pigeon, when it was confirmed here", () => expect(plainSshError(said(knownFile()), "box")).toMatch(/remove it from Pigeon/));
  it("never shows a command a server put together", () => expect(plainSshError(said("/x", 'a";calc'), "box")).not.toContain("ssh-keygen"));
});

describe("a program whose connection is cut", () => {
  const make = (from?: "acked" | "turn") => {
    const sent: Record<string, any>[] = [];
    let up = true;
    const p = new RemoteProcess({ key: "k", kind: "codex", tool: "codex", args: [], cwd: "/", from }, (m) => up && !!sent.push(m), () => {});
    p.direct = true;
    const lines: string[] = [];
    p.on("line", (l: string) => lines.push(l));
    return { p, sent, lines, link: (on: boolean) => (up = on) };
  };
  const opened = (lastIn = 0) => ({ t: "opened" as const, lastIn, busy: true, seq: 1 });

  it("a question heard before isn't heard again, whether it was answered meanwhile or not", () => {
    const { p, lines, link, sent } = make();
    p.connected();
    p.hear(opened());
    p.hear({ t: "out", s: 1, l: "ask" });
    link(false);
    p.stdin.write("answer\n");
    link(true);
    p.connected();
    expect(sent.at(-1)).toMatchObject({ t: "open", from: 1 });
    p.hear({ t: "out", s: 0, ask: 1, l: "ask" });
    p.hear(opened());
    expect(sent.at(-1)).toMatchObject({ t: "in", n: 1, l: "answer" });
    expect(lines).toEqual(["ask"]);
  });

  it("Pigeon started again: an open question comes, once, however often the line drops", () => {
    const { p, lines, sent } = make("acked");
    for (let i = 0; i < 3; i++) {
      p.connected();
      expect(sent.at(-1)).toMatchObject({ t: "open", from: "acked" });
      p.hear(opened());
      p.hear({ t: "out", s: 0, ask: 7, l: "ask" });
    }
    expect(lines).toEqual(["ask"]);
  });

  it("what it was told is known to be there once the server says so", () => {
    const { p } = make();
    const there: string[] = [];
    p.on("arrived", (l: string) => there.push(l));
    p.connected();
    p.hear(opened());
    p.stdin.write("one\ntwo\nthree\n");
    p.hear({ t: "heard", n: 1 });
    expect(there).toEqual(["one"]);
    p.hear(opened(2));
    expect(there).toEqual(["one", "two"]);
  });

  it("its end is confirmed, so the server can let go of its last words", () => {
    const { p, sent } = make();
    p.connected();
    p.hear(opened());
    p.hear({ t: "exit", code: 0, err: null });
    expect(sent.at(-1)).toMatchObject({ t: "end", key: "k", hard: false });
  });
});
