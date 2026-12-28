// What Percy talks through: his tool host and the connected apps' client (each tried on the other),
// an app that forgets its session, and his files on the disk and in the sync.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appsPort } from "../src/main/percy/apps.ts";
import { startToolHost } from "../src/main/percy/server.ts";
import { PercyFiles } from "../src/main/percy/sync.ts";
import type { PcFile } from "../src/percy/store.ts";

const ends: (() => void)[] = [];
afterEach(() => ends.splice(0).forEach((f) => f()));

describe("his tools and the connected apps", () => {
  const tools = (used: unknown[]) => ({
    list: [
      { name: "look_up", description: "Looks", inputSchema: { type: "object" }, readOnly: true },
      { name: "send_mail", description: "Sends", inputSchema: { type: "object" }, readOnly: false },
    ],
    call: async (name: string, args: Record<string, unknown>) => (used.push([name, args]), { text: `did ${name}` }),
  });
  it("a turn's address works until the turn ends, and for nobody else", async () => {
    const host = await startToolHost("1");
    ends.push(() => host.stop());
    const used: unknown[] = [];
    const t = host.open(tools(used));
    const post = (url: string, headers: Record<string, string> = {}) => fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "look_up", arguments: { a: 1 } } }) });
    expect(((await (await post(t.url)).json()) as { result: { content: { text: string }[] } }).result.content[0].text).toBe("did look_up");
    expect((await post(t.url.replace(/.$/, "_").replace(/_$/, "x_"))).status).toBe(404);
    expect((await post(t.url, { origin: "https://example.com" })).status).toBe(404); // a web page
    t.close();
    expect((await post(t.url)).status).toBe(404);
    expect(used).toHaveLength(1);
  });
  it("reads an app's tools and which only read; off for him means off", async () => {
    const host = await startToolHost("1");
    ends.push(() => host.stop());
    const used: unknown[] = [];
    const url = host.open(tools(used)).url;
    let off: string[] = [];
    const apps = appsPort({ servers: () => ({ Mail: { url, signIn: false }, Linear: { url: "http://127.0.0.1:1/", signIn: true } }) }, () => off);
    expect(await apps.list()).toEqual([{ name: "Linear", from: "server", state: "sign-in" }, { name: "Mail", from: "server", state: "on" }]);
    expect((await apps.tools("Mail")).map((t) => [t.name, t.reads])).toEqual([["look_up", true], ["send_mail", false]]);
    expect(await apps.call("Mail", "look_up", { q: "x" })).toEqual({ text: "did look_up", isError: false });
    off = ["Mail"];
    expect((await apps.list())[1].state).toBe("off");
    await expect(apps.call("Mail", "send_mail", {})).rejects.toThrow("switched off");
    await expect(apps.call("Nope", "x", {})).rejects.toThrow("isn’t connected");
    expect(used).toHaveLength(1);
  });
  it("an app that forgot the session: a question is asked again, something that acts is not", async () => {
    let session = 1;
    const acted: string[] = [];
    const server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        const m = JSON.parse(raw) as { id?: number; method: string };
        if (m.method === "initialize") {
          res.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": String(session) });
          // (A note first, and the answer in two pieces.)
          res.write(`data: {"jsonrpc":"2.0","method":"notifications/message"}\n\ndata: {"jsonrpc":"2.0","id":${m.id},`);
          return void setTimeout(() => res.end(`"result":{"protocolVersion":"2025-06-18"}}\n\n`), 10);
        }
        if (req.headers["mcp-session-id"] !== String(session)) return void res.writeHead(404).end();
        if (m.id === undefined) return void res.writeHead(202).end();
        if (m.method === "tools/call") acted.push(m.method);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: m.method === "tools/list" ? { tools: [{ name: "read_it", inputSchema: {}, annotations: { readOnlyHint: true } }] } : { content: [{ type: "text", text: "ok" }] } }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    ends.push(() => (server.close(), server.closeAllConnections()));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    const apps = appsPort({ servers: () => ({ A: { url, signIn: false } }) }, () => []);
    expect((await apps.call("A", "write_it", {})).text).toBe("ok");
    session = 2;
    await expect(apps.call("A", "write_it", {})).rejects.toThrow();
    expect(acted).toHaveLength(1);
    expect((await apps.tools("A"))[0].name).toBe("read_it");
  });
});

describe("his files", () => {
  const make = (o: { person?: string; remote?: string; team?: boolean } = { remote: "r" }) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "percy-files-"));
    ends.push(() => fs.rmSync(root, { recursive: true, force: true }));
    const repo = path.join(root, "repo");
    fs.mkdirSync(path.join(repo, "_shared", "percy", "me"), { recursive: true });
    if (o.team) fs.writeFileSync(path.join(repo, "_shared", "team.json"), "{}");
    let file: PcFile = { v: 1, pc: "home-pc", name: "Home PC", entries: { settings: { at: 5, v: { on: true } } } } as PcFile;
    const ran: string[][] = [];
    const files = new PercyFiles({ dir: path.join(root, "data"), repo, config: () => o, machine: () => "Home PC", engine: async (args) => (ran.push(args), { ok: true, json: { ok: true, rev: "a", value: null } as never }), log: () => {} }, () => file);
    ends.push(() => files.stop());
    return { root, repo, files, ran, set: (f: PcFile) => (file = f), shared: path.join(repo, "_shared", "percy", "me") };
  };
  it("keeps them whole, and takes a damaged one back from the sync's copy", () => {
    const { root, files, shared } = make();
    files.save();
    expect(files.own().entries.settings.v).toEqual({ on: true });
    fs.writeFileSync(path.join(root, "data", "percy", "own.json"), '{"v":1,"pc":"home');
    expect(files.own().entries).toEqual({});
    fs.writeFileSync(path.join(shared, "home-pc.json"), JSON.stringify({ v: 1, pc: "home-pc", name: "Home PC", entries: { settings: { at: 5, v: { on: true } } } }));
    expect(files.own().entries.settings.v).toEqual({ on: true });
  });
  it("sees another PC's file once each time it changes, never its own", () => {
    const { files, shared } = make();
    expect(files.others()).toBeNull(); // nobody else
    fs.writeFileSync(path.join(shared, "home-pc.json"), "{}");
    fs.writeFileSync(path.join(shared, "work-pc.json"), JSON.stringify({ v: 1, pc: "work-pc", name: "Work PC", entries: {} }));
    expect(files.others()?.map((f) => f.name)).toEqual(["Work PC"]);
    expect(files.others()).toBeNull();
  });
  it("in a shared workspace nothing leaves this PC, and nobody else's is read", () => {
    for (const o of [{ remote: "r", person: "p1" }, { remote: "r", team: true }]) {
      const { files, ran, shared } = make(o);
      fs.writeFileSync(path.join(shared, "work-pc.json"), JSON.stringify({ v: 1, pc: "work-pc", name: "Work PC", entries: { x: { at: 1, v: 1 } } }));
      expect(files.shared()).toBe(true);
      expect(files.others()).toEqual([]);
      expect(files.lease()).toBeNull();
      files.dirty(true);
      files.catchUp();
      expect(ran).toEqual([]);
    }
  });
});

it("a workspace that becomes shared: what this PC had written there is emptied, once", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "percy-scrub-"));
  ends.push(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, "repo", "_shared", "percy", "me");
  fs.mkdirSync(folder, { recursive: true });
  const file: PcFile = { v: 1, pc: "home-pc", name: "Home PC", entries: { settings: { at: 5, v: { on: true } } } };
  fs.writeFileSync(path.join(folder, "home-pc.json"), JSON.stringify(file));
  const wrote: unknown[] = [];
  let person: string | undefined;
  const files = new PercyFiles({ dir: path.join(root, "data"), repo: path.join(root, "repo"), config: () => ({ remote: "r", person }), machine: () => "Home PC", engine: async (args) => (wrote.push(JSON.parse(fs.readFileSync(args[args.indexOf("--file") + 1], "utf8"))), { ok: true, json: null }), log: () => {} }, () => file);
  files.scrub();
  expect(wrote).toEqual([]);
  person = "p1";
  files.scrub();
  files.scrub();
  expect(wrote).toEqual([{ v: 1, pc: "home-pc", name: "Home PC", entries: {} }]);
  expect(files.lease()).toBeNull();
});
