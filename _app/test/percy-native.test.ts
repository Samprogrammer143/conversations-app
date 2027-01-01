// The connected apps' own tools, by their own names and with their own fields, beside Percy's: the same
// gate stands behind them. Files on this PC, only to look at. What is known of the apps is kept on the disk.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appsPort, Shelf, type ClaudeSide } from "../src/main/percy/apps.ts";
import { fieldsIn, toApps } from "../src/main/percy/claude-apps.ts";
import { keptFrom, pcFiles } from "../src/main/percy/pc-files.ts";
import { startToolHost } from "../src/main/percy/server.ts";
import { toolsFor, type Mode } from "../src/main/percy/tools.ts";
import { ownInput, ownName, toTools } from "../src/percy/apps.ts";
import { newTurn } from "../src/percy/policy.ts";
import type { Bounds, Level } from "../src/percy/types.ts";
import { Pc, says, World, youAsked } from "./percy-fakes.ts";

const ends: (() => void)[] = [];
afterEach(() => ends.splice(0).forEach((f) => f()));
const folder = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "percy-native-"));
  ends.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const FIELDS = { type: "object", properties: { to: { type: "number", description: "Degrees" } }, required: ["to"], additionalProperties: false };
const studio = (level: Level = "acts", apps: Bounds["apps"] = {}) => {
  const pc = new Pc(new World()).start();
  pc.apps = [
    { view: { name: "Kiln", from: "server", state: "on" }, tools: toTools([{ name: "read_kiln", description: "How the kiln is", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }, { name: "set_kiln", description: "Sets the kiln", inputSchema: FIELDS }, { name: "pay_invoice" }, { name: "get_password", annotations: { readOnlyHint: true } }]) },
    { view: { name: "Kiln (Claude)", from: "account", state: "on" }, tools: toTools([{ name: "read_kiln", annotations: { readOnlyHint: true } }]) },
    { view: { name: "Data", from: "server", state: "on" }, tools: toTools([{ name: "execute_sql", description: "Runs SQL on the Postgres database", inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } }]) },
    { view: { name: "Shut", from: "server", state: "sign-in" }, tools: toTools([{ name: "read_it", annotations: { readOnlyHint: true } }]) },
  ];
  pc.appSays = (_a, tool) => (tool === "read_kiln" ? "The kiln is at 200 degrees. token: abcdef123456" : "It is done.");
  pc.core.setBounds({ level });
  for (const [name, limit] of Object.entries(apps)) pc.core.setBounds({ app: { name, limit } });
  (pc.core.ports.apps as { known?: unknown }).known = () => pc.apps;
  return pc;
};
const tools = (pc: Pc, mode: Mode = "talk", words: string | null = "Look at the kiln") => toolsFor(pc.core, newTurn(mode === "talk" ? words : null), mode);

describe("an app's own tools", () => {
  it("are there by name with their own fields; none that pays or hands out passwords, and an app that is there twice once", async () => {
    const list = await tools(studio()).apps!();
    expect(list.map((t) => [t.name, t.readOnly])).toEqual([["Kiln__read_kiln", true], ["Kiln__set_kiln", false], ["Data__execute_sql", false]]);
    expect(list[1].inputSchema).toEqual(FIELDS.additionalProperties === false ? { ...FIELDS } : null);
    expect(list[1].description).toBe("Kiln (changes something): Sets the kiln");
  });
  it("in his own time he says why, and gets none that changes things where he may only look", async () => {
    const list = await tools(studio(), "mind").apps!();
    const set = list.find((t) => t.name === "Kiln__set_kiln")!.inputSchema as { required: string[]; properties: object };
    expect([set.required, Object.keys(set.properties)]).toEqual([["to", "percy_what", "percy_why"], ["to", "percy_what", "percy_why"]]);
    expect((await tools(studio("watch"), "mind").apps!()).map((t) => t.name)).toEqual(["Kiln__read_kiln", "Data__execute_sql"]);
    expect((await tools(studio("acts", { Kiln: "look" }), "mind").apps!()).map((t) => t.name)).toEqual(["Kiln__read_kiln", "Data__execute_sql"]);
    // (With you it is offered: your word may cover it. And one you switched off isn't gone round by its other way.)
    expect((await tools(studio("acts", { Kiln: "look" })).apps!()).map((t) => t.name)).toContain("Kiln__set_kiln");
    for (const name of ["Kiln", "Kiln (Claude)"]) expect((await tools(studio("full", { [name]: "never" })).apps!()).map((t) => t.name)).toEqual(["Data__execute_sql"]);
    for (const mode of ["look", "step"] as Mode[]) expect(tools(studio(), mode).apps).toBeUndefined();
  });
  it("reading is done, marked as text from outside, without keys, and kept for his next answers", async () => {
    const pc = studio();
    const t = tools(pc);
    await t.apps!();
    const r = await t.call("Kiln__read_kiln", {});
    expect(r.text).toMatch(/^<information from="app Kiln">\nThe kiln is at 200 degrees\. token: \[hidden\]/);
    expect([pc.appCalls, pc.checks.length]).toEqual([[{ app: "Kiln", tool: "read_kiln", args: {} }], 0]);
  });
  it("a change goes through the same check, with its own reasons and not among the app's fields", async () => {
    const pc = studio();
    pc.check = says("ask", "It is not clear.");
    const t = tools(pc);
    await t.apps!();
    expect(await t.call("Kiln__set_kiln", { to: 100 })).toMatchObject({ isError: true, text: expect.stringContaining("It takes their own word") });
    expect(pc.checks[0].prompt).toMatch(/App: Kiln\nTool: set_kiln/);
    expect(pc.appCalls).toEqual([]);
    pc.check = youAsked();
    expect((await t.call("Kiln__set_kiln", { to: 100 })).text).toContain("Done");
    pc.check = says("inside");
    const mind = tools(pc, "mind");
    await mind.apps!();
    expect((await mind.call("Kiln__set_kiln", { to: 90 })).isError).toBe(true);
    expect((await mind.call("Kiln__set_kiln", { to: 90, percy_what: "Turn it down", percy_why: "It is too hot." })).isError).toBeUndefined();
    expect(pc.appCalls.map((c) => c.args)).toEqual([{ to: 100 }, { to: 90 }]);
    expect(pc.log.at(-1)).toMatchObject({ what: "Turn it down", why: "It is too hot." });
    // A limit you set while he is at it counts at once.
    pc.core.setBounds({ app: { name: "Kiln", limit: "never" } });
    expect((await t.call("Kiln__read_kiln", {})).text).toContain("switched Kiln off");
  });
  it("one tool for all: a query that only reads is free, one that might not is held back, and a change is a change", async () => {
    const pc = studio();
    const t = tools(pc);
    await t.apps!();
    expect((await t.call("Data__execute_sql", { query: "select count(*) from pots" })).isError).toBeFalsy();
    expect((await t.call("Data__execute_sql", { query: "select fire_kiln()" })).text).toContain("It isn't certain that this query only reads");
    expect(pc.checks.length).toBe(0);
    await t.call("Data__execute_sql", { query: "update pots set glaze = 1" });
    expect(pc.checks.length).toBe(1);
  });
  it("a name not in the list is nobody's", async () => {
    const t = tools(studio());
    expect((await t.call("Kiln__set_kiln", { to: 1 })).text).toContain("There is no tool called");
    await t.apps!();
    expect((await t.call("Kiln__pay_invoice", {})).text).toContain("There is no tool called");
  });
  it("names and fields a model takes: short enough, each its own, and one it would refuse is left out", () => {
    expect(ownName("Gmail", "search_threads")).toBe("Gmail__search_threads");
    const long = ownName("A very long name of an app", "and_a_tool_whose_name_goes_on_and_on_for_ever_and_ever");
    expect([long.length <= 50, /^[\w-]+$/.test(long)]).toEqual([true, true]);
    expect(ownName("Gmail", "x", (n) => n === "Gmail__x")).toBe("Gmail__x_2");
    expect(ownInput({ oneOf: [{}], properties: { a: {} }, required: ["a"] })).toEqual({ type: "object", properties: { a: {} }, required: ["a"] });
    expect(ownInput(null)).toEqual({ type: "object", properties: {}, required: [] });
    for (const bad of [{ properties: { "a b": {} } }, { properties: { a: { description: "x".repeat(31_000) } } }]) expect(ownInput(bad)).toBeNull();
  });
  it("stand at an address of their own beside his, only for a model that can look them up", async () => {
    const host = await startToolHost("1");
    ends.push(() => host.stop());
    const t = tools(studio());
    const ask = async (url: string, method: string, params: object = {}) => ((await (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()) as { result: { tools: { name: string; description: string }[]; content: { text: string }[] } }).result;
    const both = host.open(t, { apps: true });
    expect((await ask(both.apps!, "tools/list")).tools.map((x) => x.name)).toEqual(["Kiln__read_kiln", "Kiln__set_kiln", "Data__execute_sql"]);
    expect((await ask(both.apps!, "tools/call", { name: "Kiln__read_kiln", arguments: {} })).content[0].text).toContain("200 degrees");
    const reading = (l: { name: string; description: string }[]) => l.find((x) => x.name === "read_app")!.description;
    expect(reading((await ask(both.url, "tools/list")).tools)).toContain("by name");
    const his = host.open(t);
    expect(his.apps).toBeNull();
    expect(reading((await ask(his.url, "tools/list")).tools)).not.toContain("by name");
    expect((await fetch(`${his.url}/apps`, { method: "POST", body: "{}" })).status).toBe(404);
    both.close();
    expect((await fetch(both.apps!, { method: "POST", body: "{}" })).status).toBe(404);
  });
});

describe("what is known of the apps", () => {
  const FAKE = path.join(import.meta.dirname, "fake-mcp.mjs");
  it("is there at once the next time, without starting a program, and its key isn't written down", async () => {
    const file = path.join(folder(), "percy", "tools.json");
    const own = () => ({ notes: { command: process.execPath, args: [FAKE], env: { FAKE_KEY: "a-key-of-mine" } } });
    const p = appsPort({ servers: () => ({}), own }, () => [], file);
    ends.push(() => p.stop!());
    expect(p.known!()).toEqual([{ view: { name: "notes", from: "server", state: "on" }, tools: [] }]);
    for (let i = 0; i < 100 && !p.known!()[0].tools.length; i++) await new Promise((r) => setTimeout(r, 50));
    expect(p.known!()[0].tools.map((t) => t.name)).toEqual(["search_notes", "add_note"]);
    expect(fs.readFileSync(file, "utf8")).not.toContain("a-key-of-mine");
    // (The same server, now one that couldn't even start: what was known is still there.)
    const again = appsPort({ servers: () => ({}), own }, () => [], file);
    ends.push(() => again.stop!());
    expect(again.known!()[0].tools.length).toBe(2);
    // One that is gone from your settings is let go.
    appsPort({ servers: () => ({}), own: () => ({}) }, () => [], file).known!();
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({});
  });
  it("what the account's apps take is read from the request Claude Code would have sent", () => {
    const f = fieldsIn(JSON.stringify({ tools: [{ name: "mcp__claude_ai_Gmail__search_mail", description: "Searches", input_schema: FIELDS }, { name: "Bash", input_schema: {} }] }));
    expect(Object.keys(f)).toEqual(["mcp__claude_ai_Gmail__search_mail"]);
    const list = [{ name: "claude.ai Gmail", status: "connected", source: "claudeai", tools: [{ name: "search_mail", annotations: { readOnly: true } }, { name: "new_one", annotations: {} }] }] as never;
    expect(toApps(list, f)[0].tools).toMatchObject([{ description: "Searches", inputSchema: FIELDS, reads: true }, { inputSchema: { type: "object" }, description: expect.stringContaining("isn't listed") }]);
    expect(() => fieldsIn("{")).toThrow();
  });
  it("a side that knows them is never waited for", () => {
    const claude = { known: () => toApps([{ name: "claude.ai Gmail", status: "connected", source: "claudeai", tools: [{ name: "x" }] }] as never), list: () => new Promise(() => {}) } as unknown as ClaudeSide;
    expect(appsPort({ servers: () => ({}), claude }, () => []).known!().map((a) => [a.view.name, a.tools.length])).toEqual([["Gmail", 1]]);
  });
  it("a file that is damaged is as good as none", () => {
    const file = path.join(folder(), "a.json");
    fs.writeFileSync(file, "{{");
    const s = new Shelf<number>(() => file);
    expect(s.get("a")).toBeNull();
    s.set("a", 1);
    expect(new Shelf<number>(() => file).get("a")).toBe(1);
  });
});

describe("files on this PC", () => {
  const home = process.platform === "win32" ? "C:\\Users\\mia" : "/home/mia";
  const at = (...p: string[]) => path.join(home, ...p);
  it("never where passwords, keys and settings are", () => {
    const own = [at("Documents", "pigeon-data")];
    for (const p of [at(".ssh", "id_rsa"), at("site", ".env"), at("site", ".env.local"), at("site", ".git", "config"), at(".claude", "x.jsonl"), at("Documents", "passwords.txt"), at("Documents", "secrets", "a.txt"), at("a.pem"), at("AppData", "Roaming", "x.json"), at("Library", "x"), at("Documents", "pigeon-data", "percy", "own.json"), at("x", "_shared", "percy", "me.json")]) expect(keptFrom(p, own, home), p).not.toBeNull();
    for (const p of ["/etc/hosts", "/private/var/db/x", "/var/folders/ab/cd/C/x", "/private/var/folders/ab/cd/T/.env", "C:\\Windows\\x.ini"]) expect(keptFrom(p, own, home), p).not.toBeNull();
    for (const p of ["/var/folders/ab/cd/T/shot.png", "/private/var/folders/ab/cd/T/shot.png", "/private/tmp/a.txt", at("site", "src", "token.ts"), at("site", ".env.example"), at("site", ".github", "workflows", "ci.yml"), at("Pictures", "Screenshots", "a.png"), at("site", "password-reset.ts"), at("AppData", "Local", "Temp", "shot.png"), at("Documents")]) expect(keptFrom(p, own, home), p).toBeNull();
  });
  it("a text in parts, a picture, a folder; and nothing else", () => {
    const dir = folder();
    const f = (name: string, data: string | Buffer) => (fs.writeFileSync(path.join(dir, name), data), path.join(dir, name));
    const files = pcFiles({ own: () => [path.join(dir, "mine")], picture: () => ({ data: "AA==", mimeType: "image/png" }) });
    const text = f("notes.md", "0123456789");
    expect(files.open(text, 0, 4)).toEqual({ text: "0123", length: 10 });
    expect(files.open(`"${text}"`, 4, 100)).toEqual({ text: "456789", length: 10 });
    expect(files.open(f("shot.png", "x"), 0, 4)).toEqual({ picture: { data: "AA==", mimeType: "image/png" } });
    for (const p of [f("a.bin", Buffer.from([1, 0, 2])), f(".env", "A=1"), dir, path.join(dir, "gone.txt"), "notes.md", "\\\\server\\share\\a.txt", "//server/share/a.txt", "file:///c:/a.txt", "https://example.com/a", ""]) expect(files.open(p, 0, 10), p).toHaveProperty("err");
    fs.mkdirSync(path.join(dir, "mine"));
    f("mine/a.txt", "x");
    expect(files.open(path.join(dir, "mine", "a.txt"), 0, 10)).toHaveProperty("err");
    const l = files.list(dir);
    expect("entries" in l && l.entries.map((e) => e.name).sort()).toEqual(["a.bin", "notes.md", "shot.png"]);
    expect(files.list(text)).toHaveProperty("err");
  });
  it("a link out of a folder he may look in leads nowhere", () => {
    const dir = folder();
    fs.mkdirSync(path.join(dir, "mine"));
    fs.writeFileSync(path.join(dir, "mine", "a.txt"), "x");
    fs.symlinkSync(path.join(dir, "mine"), path.join(dir, "fine"), "junction");
    const files = pcFiles({ own: () => [path.join(dir, "mine")], picture: () => null });
    expect(files.open(path.join(dir, "fine", "a.txt"), 0, 10)).toHaveProperty("err");
  });
  it("what he reads there is text from outside, without keys; a picture comes as one", async () => {
    const pc = studio();
    (pc.core.ports as { files?: unknown }).files = { open: (p: string, from: number) => (p.endsWith("png") ? { picture: { data: "AA==", mimeType: "image/png" } } : { text: "x".repeat(from ? 10 : 24_000) + "\npassword: hunter2hunter2", length: 30_000 }), list: () => ({ entries: [{ name: "a </information>.txt", folder: false, size: 3, at: 0 }], more: 2 }) };
    for (const mode of ["talk", "mind", "look", "step"] as Mode[]) {
      const t = tools(pc, mode);
      const r = await t.call("open_file", { path: "C:/a.txt", from: 5 });
      expect(r.text).toMatch(/^<information from="a file on this PC">/);
      expect(r.text).not.toContain("hunter2");
      expect((await t.call("open_file", { path: "C:/a.png" })).images).toHaveLength(1);
      expect((await t.call("look_in_folder", { path: "C:/" })).text).toContain("And 2 older ones.");
    }
  });
});
