// The apps you connected in Pigeon (main/connections): what goes to your other PCs and what never
// does, one sign-in for all of them however often it is renewed, which model gets which app, the
// search over the public registry, and an account's apps answered for as a server.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AppOffer } from "../src/shared/connections";
import { Asks } from "../src/main/connections/asks";
import { ConnectionStore, hasKey, slug, type SharedSecrets } from "../src/main/connections/store";
import { Catalogue, KNOWN, fromRegistry } from "../src/main/connections/catalogue";
import { toChatGptApps } from "../src/main/connections/chatgpt-apps";
import { answer, type Bridge } from "../src/main/connections/bridge";
import { Connections, splitCommand } from "../src/main/connections/service";
import { McpHub, serverId, type Protector } from "../src/main/mcp-hub/hub";
import { access, forClaude, setHub, throughHub } from "../src/main/mcp-hub";
import { ownApps } from "../src/main/codex/mcp";
// @ts-expect-error plain JavaScript
import { fakeWeb } from "./helpers/fake-mcp-web.mjs";

const protector: Protector = {
  available: () => true,
  encrypt: (plain) => Buffer.from(`sealed:${Buffer.from(plain).toString("hex")}`),
  decrypt: (sealed) => Buffer.from(sealed.toString().slice(7), "hex").toString(),
};
const ends: (() => unknown)[] = [];
afterEach(async () => {
  for (const e of ends.splice(0).reverse()) await e();
});
const temp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "connections-"));
  ends.push(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
/** The saved passwords as two PCs have them: what one writes the other has once it pulled. */
function vault() {
  const cloud = new Map<string, { value: string; at: number }>();
  let at = 0;
  const pc = (): SharedSecrets & { have: Map<string, { value: string; at: number }> } => {
    const have = new Map(cloud);
    return {
      have,
      read: (n) => have.get(n) ?? null,
      write: (n, v) => {
        for (const m of [have, cloud]) if (v === null) m.delete(n);
          else m.set(n, { value: v, at: ++at });
      },
      pull: async () => {
        have.clear();
        for (const [k, v] of cloud) have.set(k, v);
      },
    };
  };
  return { cloud, pc };
}
/** One PC's list; `repo` is the working copy all of them share here. */
function pc(name: string, repo: string, secrets?: SharedSecrets, clock = { t: 1000 }) {
  const dir = temp();
  const store = new ConnectionStore({ dir, repo, config: () => ({ remote: "r" }), machine: () => name, log: () => {}, protector, secrets, now: () => ++clock.t, engine: async () => ({ ok: true, json: null }) });
  ends.push(() => store.stop());
  const up = () => {
    const f = path.join(repo, "_shared", "percy", "connections", `${name.toLowerCase().replace(/ /g, "-")}.json`);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(store.file()));
    return fs.readFileSync(f, "utf8");
  };
  return { dir, store, up };
}
const free = () => false;

describe("the list of apps", () => {
  it("goes to your other PCs, and so does taking one away and turning a model off", () => {
    const repo = temp();
    const clock = { t: 1000 };
    const home = pc("Home PC", repo, undefined, clock);
    const laptop = pc("Laptop", repo, undefined, clock);
    home.store.add({ title: "Notion", by: "app" }, { url: "https://mcp.notion.com/mcp" }, free);
    home.store.setOff("notion", "gemini", true);
    home.up();
    laptop.store.look();
    expect(laptop.store.servers()).toEqual({ notion: { type: "http", url: "https://mcp.notion.com/mcp" } });
    expect(laptop.store.from("notion")).toBe("Home PC");
    expect(home.store.from("notion")).toBeNull();
    expect([...laptop.store.offFor("gemini")]).toEqual(["notion"]);
    expect([...laptop.store.offFor("claude")]).toEqual([]);
    laptop.store.remove("notion");
    laptop.up();
    home.store.look();
    expect(home.store.apps()).toEqual([]);
    expect([...home.store.offFor("gemini")]).toEqual([]);
  });

  it("never puts a key or a command in the repository; they come with the saved passwords", () => {
    const repo = temp();
    const v = vault();
    const home = pc("Home PC", repo, v.pc());
    home.store.add({ title: "Reports", by: "you" }, { url: "https://r.example/mcp", headers: { Authorization: "Bearer very-secret" } }, free);
    home.store.add({ title: "Tool", by: "you" }, { command: "tool.exe", args: ["--token", "also-secret"] }, free);
    const written = home.up();
    expect(written).not.toMatch(/very-secret|also-secret|tool\.exe|r\.example/);
    expect(fs.readFileSync(path.join(home.dir, "connections", "ways.json"), "utf8")).not.toMatch(/very-secret|also-secret/);

    // A PC that wasn't let in to the passwords knows of them, and starts nothing.
    const stranger = pc("Stranger", repo);
    expect(stranger.store.apps().map((a) => a.name).sort()).toEqual(["reports", "tool"]);
    expect(stranger.store.servers()).toEqual({});
    const laptop = pc("Laptop", repo, v.pc());
    expect(laptop.store.servers()).toEqual({
      reports: { type: "http", url: "https://r.example/mcp", headers: { Authorization: "Bearer very-secret" } },
      tool: { type: "stdio", command: "tool.exe", args: ["--token", "also-secret"] },
    });
    laptop.store.remove("tool");
    expect([...v.cloud.keys()]).toEqual(["WAY_reports"]);
  });

  it("runs no command and opens no odd address somebody wrote into the repository", () => {
    const repo = temp();
    const dir = path.join(repo, "_shared", "percy", "connections");
    fs.mkdirSync(dir, { recursive: true });
    const app = (name: string, more: object) => [`app:${name}`, { v: { name, title: name, by: "you", at: 5, ...more }, at: 5, by: "x" }];
    fs.writeFileSync(path.join(dir, "x.json"), JSON.stringify({ v: 1, pc: "x", name: "X", entries: Object.fromEntries([app("a", { command: "calc.exe", args: [] }), app("b", { url: "file:///c:/x" }), app("c", { url: "http://evil.example/mcp" }), app("d", { sealed: true, command: "calc.exe" }), app("e e", { url: "https://ok.example" })]) }));
    const me = pc("Me", repo, vault().pc());
    expect(me.store.apps().map((a) => a.name).sort()).toEqual(["a", "b", "c", "d"]);
    expect(me.store.servers()).toEqual({});
  });

  it("names two accounts of one app apart, each with its own sign-in", () => {
    const me = pc("Me", temp());
    me.store.add({ title: "Notion", by: "app" }, { url: "https://mcp.notion.com/mcp" }, free);
    const two = me.store.add({ title: "Notion", by: "app", account: "Shop" }, { url: "https://mcp.notion.com/mcp" }, free);
    const three = me.store.add({ title: "Notion", by: "app" }, { url: "https://x.example" }, (n) => n === "notion-2");
    expect([two.name, three.name]).toEqual(["notion-shop", "notion-3"]);
    expect(me.store.servers()["notion-shop"].url).toBe("https://mcp.notion.com/mcp#notion-shop");
  });

  it("knows a key when it sees one", () => {
    expect(hasKey({ url: "https://mcp.notion.com/mcp" })).toBe(false);
    expect(hasKey({ url: "https://x.example/mcp?api_key=abcdef123456" })).toBe(true);
    expect(hasKey({ url: "https://x.example/mcp", headers: { A: "b" } })).toBe(true);
    expect(slug("Google Calendar")).toBe("google-calendar");
    expect(slug("日本")).toBe("app");
    expect(splitCommand(`npx -y "my server" --x='a b'`).slice(0, 3)).toEqual(["npx", "-y", "my server"]);
  });
});

describe("one sign-in, on every PC", () => {
  async function two() {
    const web = await fakeWeb();
    ends.push(() => web.close());
    const v = vault();
    const hub = async (secrets: ReturnType<typeof v.pc>) => {
      const h = new McpHub(((d) => () => d)(temp()), protector, secrets);
      await h.start();
      ends.push(() => h.stop());
      h.add([{ name: "notes", url: `${web.origin}/mcp` }]);
      const id = serverId("notes", `${web.origin}/mcp`);
      const ask = () => fetch(h.urlFor(id)!, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }).then((r) => r.status);
      return { h, id, ask, secrets, signIn: async () => fetch((await h.signIn(id)).url).then((r) => r.status) };
    };
    return { web, v, a: await hub(v.pc()), b: await hub(v.pc()) };
  }

  it("is used by the second PC without signing in again", async () => {
    const { a, b } = await two();
    expect(await a.ask()).toBe(401);
    expect(await a.signIn()).toBe(200);
    expect(await a.ask()).toBe(200);
    await b.secrets.pull();
    b.h.adopt();
    expect(b.h.state(b.id)).toBe("signed-in");
    expect(await b.ask()).toBe(200);
  });

  it("stays good when both renew it in turn (each renewal ends the one before)", async () => {
    const { web, a, b } = await two();
    await a.signIn();
    await b.secrets.pull();
    b.h.adopt();
    for (const p of [a, b, a, b, b, a]) {
      web.good.clear(); // (Its token ran out.)
      expect(await p.ask()).toBe(200);
    }
    expect(web.seen.refreshed).toBe(6);
  });

  it("takes the other PC's new sign-in whole, with the registration it belongs to", async () => {
    const { web, a, b } = await two();
    await a.signIn();
    await b.signIn(); // (With a registration of its own.)
    web.good.clear();
    expect(await a.ask()).toBe(200);
    web.good.clear();
    expect(await b.ask()).toBe(200);
  });

  it("signed out on one PC is no longer handed on", async () => {
    const { v, a } = await two();
    await a.signIn();
    expect(v.cloud.size).toBe(1);
    a.h.signOut(a.id);
    expect(v.cloud.size).toBe(0);
    expect(await a.ask()).toBe(401);
  });

  it("keeps two accounts of one app apart", async () => {
    const { web, a } = await two();
    const url = `${web.origin}/mcp#notes-shop`;
    a.h.add([{ name: "notes-shop", url }]);
    await a.signIn();
    expect(a.h.state(serverId("notes-shop", url))).toBe("open");
    expect(a.h.state(a.id)).toBe("signed-in");
    expect((await a.h.signIn(serverId("notes-shop", url))).url).not.toContain("%23");
  });
});

describe("who gets which app", () => {
  async function hubbed() {
    const h = new McpHub(((d) => () => d)(temp()), protector);
    await h.start();
    setHub(h);
    const before = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = temp();
    ends.push(() => {
      h.stop();
      setHub(null);
      ownApps.servers = () => ({});
      access.off = () => new Set();
      access.bridges = () => [];
      if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = before;
    });
    ownApps.servers = () => ({ notion: { type: "http", url: "https://mcp.notion.com/mcp" }, keyed: { type: "http", url: "https://k.example/mcp", headers: { Authorization: "Bearer very-secret" } } });
    return h;
  }

  it("every model has it, through the hub, and none sees its key", async () => {
    await hubbed();
    const cwd = temp();
    const claude = forClaude(cwd);
    expect(Object.keys(claude.mcpServers).sort()).toEqual(["keyed", "notion"]);
    expect(JSON.stringify(claude)).not.toContain("very-secret");
    expect(JSON.stringify(claude)).toContain("127.0.0.1");
    const codex = throughHub({ notion: { url: "https://mcp.notion.com/mcp" }, keyed: { url: "https://k.example/mcp", http_headers: { Authorization: "Bearer very-secret" } } }, cwd);
    expect(JSON.stringify(codex)).not.toContain("very-secret");
  });

  it("one turned off for a model isn't given to it, whoever holds it", async () => {
    const h = await hubbed();
    const id = h.bridge({ name: "Gmail", tools: async () => [], call: async () => ({}) }, "claude");
    access.bridges = (c) => (c === "claude" ? [] : [{ name: "Gmail", id }]);
    access.off = (c) => new Set(c === "gemini" ? ["Gmail", "notion"] : c === "claude" ? ["notion", "Gmail"] : []);
    const cwd = temp();
    const servers = { notion: { url: "https://mcp.notion.com/mcp" } };
    expect(Object.keys(throughHub(servers, cwd, "chatgpt")).sort()).toEqual(["Gmail", "notion"]);
    expect(Object.keys(throughHub(servers, cwd, "gemini"))).toEqual([]);
    const claude = forClaude(cwd);
    expect(Object.keys(claude.mcpServers)).toEqual(["keyed"]);
    // (Its own account's Gmail comes to Claude by itself: its tools are kept from it.)
    expect(claude.disallowedTools).toEqual(expect.arrayContaining(["mcp__claude_ai_Gmail", "mcp__notion"]));
  });
});

describe("an account's app, answered for as a server", () => {
  const bridge = (): Bridge & { asked: unknown[] } => {
    const asked: unknown[] = [];
    return { name: "Gmail", asked, tools: async () => [{ name: "find", description: "Finds", reads: true, inputSchema: { type: "object" } } as never], call: async (t, a) => (asked.push([t, a]), { content: [] }) };
  };
  it("lists its tools and carries a call, and only to a tool it has", async () => {
    const b = bridge();
    expect((await answer(b, { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }))?.result).toMatchObject({ protocolVersion: "2025-06-18" });
    expect((await answer(b, { id: 2, method: "tools/list" }))?.result).toMatchObject({ tools: [{ name: "find", annotations: { readOnlyHint: true } }] });
    await answer(b, { id: 3, method: "tools/call", params: { name: "find", arguments: { q: 1 } } });
    expect(await answer(b, { id: 4, method: "tools/call", params: { name: "delete_everything" } })).toMatchObject({ error: { code: -32602 } });
    expect(b.asked).toEqual([["find", { q: 1 }]]);
    expect(await answer(b, { method: "notifications/initialized" })).toBeNull();
    expect(await answer(b, null as never)).toMatchObject({ error: { code: -32600 } });
    expect(await answer(b, { id: 5, method: "resources/list" })).toMatchObject({ error: { code: -32601 } });
  });

  it("knows ChatGPT's apps from its own parts", () => {
    const tool = (connector_id: string | null, connector_name: string) => ({ name: "t", description: "d", inputSchema: { type: "object" }, _meta: { connector_id, connector_name } });
    const apps = toChatGptApps({ data: [{ name: "other", tools: { z: tool("c9", "Nope") } }, { name: "codex_apps", tools: { a: tool("connector_1", "Gmail"), b: { ...tool("connector_1", "Gmail"), name: "u" }, c: tool("connector_openai_x", "Its own"), d: tool("c2", "Sites"), e: tool(null, "Nobody") } }] });
    expect(apps.map((a) => [a.name, a.tools.length])).toEqual([["Gmail", 2]]);
    expect(toChatGptApps({})).toEqual([]);
  });
});

describe("the search", () => {
  const server = (name: string, title: string, url: string, more: object = {}) => ({ server: { name, title, description: `About ${title}`, remotes: [{ type: "streamable-http", url, ...more }] } });
  const web = (list: unknown[], seen: string[] = []) => (async (u: URL) => (seen.push(String(u)), new Response(JSON.stringify({ servers: list })))) as unknown as typeof fetch;

  it("tells an app's own server from somebody else's", async () => {
    const c = new Catalogue({ fetch: web([server("io.github.someone/acme", "Acme", "https://acme-tools.example/mcp"), server("com.acme/mcp", "Acme", "https://mcp.acme.com/mcp"), server("com.other/acme", "Acme helper", "https://other.com/mcp"), server("com.acme/fake", "Acme", "https://elsewhere.example/mcp")]) });
    const { found, offline } = await c.search("acme");
    expect(offline).toBe(false);
    expect(found.filter((f) => f.by === "app").map((f) => f.from)).toEqual(["acme.com"]);
    expect(found.map((f) => f.by)).toEqual(["app", "community", "community", "community"]);
    expect(found.find((f) => f.id === "r:io.github.someone/acme")?.from).toBe("someone on GitHub");
  });

  it("puts nobody's copy of a known app in its place, and finds the known ones offline", async () => {
    const c = new Catalogue({ fetch: web([server("com.notionhelper/notion", "Notion", "https://notionhelper.com/mcp"), server("com.notion/mcp", "Notion", KNOWN.find((k) => k.id === "notion")!.url!)]) });
    const { found } = await c.search("notion");
    expect(found[0]).toMatchObject({ id: "notion", by: "app" });
    expect(found.slice(1).every((f) => f.by === "community")).toBe(true);
    const off = new Catalogue({ fetch: (async () => { throw new Error("no net"); }) as unknown as typeof fetch });
    expect(await off.search("calendar")).toMatchObject({ offline: true, found: [{ id: "google-calendar" }] });
  });

  it("connects only over https, only what it found, and asks for the key an app wants", () => {
    expect(fromRegistry(server("com.a/x", "A", "http://a.com/mcp"))).toBeNull();
    expect(fromRegistry(server("com.a/x", "A", "https://{tenant}.a.com/mcp"))).toBeNull();
    expect(fromRegistry({ server: { name: "../../x" } })).toBeNull();
    expect(fromRegistry(null)).toBeNull();
    const keyed = fromRegistry(server("com.a/x", "A", "https://a.com/mcp", { headers: [{ name: "Authorization", isRequired: true, value: "Bearer {key}" }, { name: "X-Org-Id", isRequired: true }, { name: "X-Opt" }, { name: "bad name\r\n", isRequired: true }] }))!;
    expect(keyed.found.keys).toEqual([{ name: "Authorization", label: "Key" }, { name: "X-Org-Id", label: "Org Id" }]);
    expect(new Catalogue().source("r:com.a/x")).toBeNull();
  });

  it("offers what is on this PC first, and nothing you have", () => {
    const c = new Catalogue();
    const ids = c.suggest((k) => k.id === "gmail", ["Figma", "Something"]).map((f) => f.id);
    expect(ids[0]).toBe("figma");
    expect(ids).toHaveLength(5);
    expect(ids).not.toContain("gmail");
  });
});

describe("a chat whose model needs an app", () => {
  const notion: AppOffer = { id: "notion", title: "Notion", about: "" };
  function setup() {
    const s = { on: false, running: true, did: [] as string[], offer: notion as AppOffer | string };
    const asks = new Asks({ offer: async () => s.offer, on: async () => s.on, running: () => s.running, release: async (c) => void s.did.push(`release ${c}`), send: async (c, t) => (s.did.push(`${c}: ${t}`), { ok: true }), changed: () => {}, log: () => {} });
    return { s, asks };
  }
  it("gets a card, and carries on by itself with the app once it is connected", async () => {
    const { s, asks } = setup();
    expect(await asks.ask("c1", " notion ", "claude")).toMatchObject({ isError: false });
    expect(asks.list()).toEqual([{ chat: "c1", app: notion }]);
    s.running = false;
    await asks.look();
    expect(s.did).toEqual([]);
    s.on = true;
    await Promise.all([asks.look(), asks.look()]);
    await asks.look();
    // (Afresh, or its program wouldn't have the new tools. Once.)
    expect(s.did).toEqual(["release c1", "c1: Notion is connected now. Carry on."]);
    expect(asks.list()).toEqual([]);
  });
  it("isn't interrupted: connected while it works, it carries on when it has stopped", async () => {
    const { s, asks } = setup();
    await asks.ask("c1", "notion", null);
    s.on = true;
    await asks.look();
    expect(s.did).toEqual([]);
    s.running = false;
    await asks.look();
    expect(s.did).toHaveLength(2);
  });
  it("put away, nothing is sent; and what can't be offered shows no card", async () => {
    const { s, asks } = setup();
    await asks.ask("c1", "notion", null);
    asks.forget("c1");
    Object.assign(s, { on: true, running: false });
    await asks.look();
    expect(s.did).toEqual([]);
    s.offer = "Gmail is connected already.";
    expect(await asks.ask("c1", "gmail", null)).toEqual({ text: "Gmail is connected already.", isError: true });
    expect((await asks.ask(null, "notion", null)).isError).toBe(true);
    expect((await asks.ask("c1", 5, null)).isError).toBe(true);
    expect(asks.list()).toEqual([]);
  });
});

describe("a new PC", () => {
  it("says for a week that your apps came over, unless some were added on it", () => {
    const repo = temp();
    const clock = { t: 1000 };
    const home = pc("Home PC", repo, undefined, clock);
    home.store.add({ title: "Notion", by: "app" }, { url: "https://mcp.notion.com/mcp" }, free);
    expect(home.store.cameFrom()).toBeNull();
    home.up();
    const laptop = pc("Laptop", repo, undefined, clock);
    expect(laptop.store.cameFrom()).toBe("Home PC");
    clock.t += 8 * 24 * 60 * 60_000;
    expect(laptop.store.cameFrom()).toBeNull();
    const third = pc("Third", repo, undefined, clock);
    third.store.add({ title: "Linear", by: "app" }, { url: "https://mcp.linear.app/mcp" }, free);
    expect(third.store.cameFrom()).toBeNull();
  });
});

describe("an app a model's account holds too", () => {
  /** Claude's account with these apps in it; its sign-ins can't be started from here ("Server not found"). */
  async function signedOut(names: string[], servers: Record<string, { url: string; signIn: boolean }> = {}) {
    const { store, dir } = pc("Home PC", temp());
    const opened: string[] = [];
    const claude = { list: async () => names.map((name) => ({ name, from: "account" as const, state: "sign-in" as const, tools: [] })), call: async () => ({}), signIn: async (n: string) => Promise.reject(new Error(`Server not found: claude.ai ${n}`)), reconnect: async () => {}, stop: () => {} };
    const c = new Connections({ store, hub: () => null, apps: { servers: () => servers, claude }, chatgpt: { ...claude, list: async () => [] }, signedIn: async () => true, open: async (u) => (opened.push(u), true), programs: () => [], logos: { kept: () => null, of: async () => null } as any, usedIn: () => ({}), addresses: () => ({ todoist: "https://ai.todoist.net/mcp" }), dir, home: () => dir, changed: () => {}, refresh: () => {} });
    ends.push(() => c.stop());
    await c.look(true);
    return { c, opened };
  }

  it("asks for no sign-in when the app works another way", async () => {
    const { c } = await signedOut(["Todoist", "Brevo"], { todoist: { url: "http://127.0.0.1:1/x", signIn: false } });
    const list = await c.list();
    expect(list.find((a) => a.title === "Todoist")).toMatchObject({ state: "on", accounts: [{ name: "todoist", state: "on" }] });
    expect(list.find((a) => a.title === "Brevo")).toMatchObject({ state: "sign-in" });
  });

  it("is signed in to on the account's own page when it can't be started from here", async () => {
    const { c, opened } = await signedOut(["Athlete data"]);
    expect(await c.signIn("Athlete data")).toMatchObject({ ok: true, waiting: true });
    expect(opened).toEqual([expect.stringMatching(/^https:\/\/claude\.ai\//)]);
  });
});
