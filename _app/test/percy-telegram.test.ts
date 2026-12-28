// The way to your phone: a made-up Telegram answers here, never the real one.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Telegram } from "../src/main/percy/telegram.ts";
import { botOf, phoneText, PHONE_MAX, reachWords, tokenOk, whoWrote, whyNot } from "../src/percy/telegram.ts";

const TOKEN = "1234567890:AAE-abcdefghijklmnopqrstuvwxyz012345";
const seal = { available: () => true, encrypt: (p: string) => Buffer.from(`sealed:${p}`), decrypt: (b: Buffer) => b.toString().replace(/^sealed:/, "") };

/** A Telegram that knows one bot, and whoever "pressed Start". */
function fake() {
  const calls: { method: string; token: string; body: Record<string, unknown> }[] = [];
  const updates: unknown[] = [];
  let down = false;
  const f = (async (url: string | URL, init?: RequestInit) => {
    const m = /\/bot([^/]+)\/(\w+)$/.exec(String(url))!;
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    calls.push({ token: m[1], method: m[2], body });
    const answer = (status: number, o: unknown) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
    if (down) throw new TypeError("fetch failed");
    if (m[1] !== TOKEN) return answer(401, { ok: false, description: "Unauthorized" });
    if (m[2] === "getMe") return answer(200, { ok: true, result: { id: 1, is_bot: true, username: "my_percy_bot" } });
    if (m[2] === "getUpdates") {
      const from = typeof body.offset === "number" ? body.offset : 0;
      return answer(200, { ok: true, result: updates.filter((u) => (u as { update_id: number }).update_id >= from) });
    }
    if (m[2] === "sendMessage") return answer(200, { ok: true, result: { message_id: calls.length } });
    return answer(404, { ok: false });
  }) as typeof fetch;
  let n = 100;
  const start = (chat: number, first: string, more: Record<string, unknown> = {}) => updates.push({ update_id: n++, message: { date: Math.floor(Date.now() / 1000), chat: { id: chat, type: "private" }, from: { id: chat, first_name: first, ...more }, text: "/start" } });
  return { f, calls, updates, start, off: (v: boolean) => (down = v) };
}

const dirs: string[] = [];
const made: Telegram[] = [];
function setUp(t = fake()) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "percy-phone-"));
  dirs.push(dir);
  let changed = 0;
  const file = path.join(dir, "percy-phone.json");
  const make = () => {
    const x = new Telegram({ file, seal, base: "http://telegram.test", fetch: t.f, hold: 0, changed: () => changed++ });
    made.push(x);
    return x;
  };
  return { t, file, make, tg: make(), changes: () => changed };
}
afterEach(() => {
  for (const x of made.splice(0)) x.stop();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(ok()).toBe(true);
};

describe("what is sent, and to whom", () => {
  it("knows a token when it sees one", () => {
    expect(tokenOk(TOKEN)).toBe(true);
    expect(tokenOk(` ${TOKEN}\n`)).toBe(true);
    expect(tokenOk("hello")).toBe(false);
    expect(tokenOk("123:short")).toBe(false);
  });
  it("sends his words with chats by their names, and no marks", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    expect(phoneText(`**Look** at chat:${id}.\r\n\n\n\nIt uses \`npm\`.`, { [id]: "Fix the form" })).toBe("Look at “Fix the form”.\n\nIt uses npm.");
    expect(phoneText(`chat:${id}`, {})).toBe("“a chat”");
    expect(phoneText("x".repeat(PHONE_MAX + 50), {}).length).toBe(PHONE_MAX);
  });
  it("takes the bot's name only when it is one", () => {
    expect(botOf({ username: "my_percy_bot" })).toBe("my_percy_bot");
    expect(botOf({ username: "no spaces here" })).toBeNull();
    expect(botOf(null)).toBeNull();
  });
  it("finds the person who wrote to the bot themselves, never a group, a bot or an old message", () => {
    const now = 1_800_000_000;
    const u = (id: number, m: Record<string, unknown>) => ({ update_id: id, message: { date: now, ...m } });
    const r = whoWrote(
      [
        u(1, { chat: { id: -5, type: "group" }, from: { id: 9, first_name: "Group" } }),
        u(2, { chat: { id: 7, type: "private" }, from: { id: 7, is_bot: true, first_name: "Bot" } }),
        u(3, { date: now - 100, chat: { id: 8, type: "private" }, from: { id: 8, first_name: "Old" } }),
        u(4, { chat: { id: 42, type: "private" }, from: { id: 42, first_name: "Ada", last_name: "Lovelace", username: "ada" } }),
      ],
      now - 5,
    );
    expect(r).toEqual({ next: 5, who: { chat: 42, name: "Ada Lovelace (@ada)" } });
    expect(whoWrote("nonsense", 0)).toEqual({ next: null, who: null });
  });
  it("says why Telegram refused, in plain words", () => {
    expect(whyNot(401, "Unauthorized")).toMatch(/token/);
    expect(whyNot(403, "Forbidden: bot was blocked by the user")).toMatch(/Start/);
    expect(whyNot(400, "Bad Request: chat not found")).toBe("Bad Request: chat not found");
  });
});

describe("what he is told about reaching you", () => {
  it("says how it is, each way round", () => {
    expect(reachWords({ phone: true, awake: true, battery: false })).toMatch(/on their phone.*stays awake for you\.$/s);
    expect(reachWords({ phone: false, awake: false, battery: false })).toMatch(/no way to reach them.*Nothing keeps this PC awake/s);
    expect(reachWords({ phone: false, awake: true, battery: true })).toMatch(/battery/);
  });
});

describe("setting it up", () => {
  it("refuses what is no token, and a token Telegram doesn't know, and keeps nothing", async () => {
    const { tg, t, file } = setUp();
    expect(await tg.start("nope")).toMatchObject({ ok: false });
    expect(t.calls.length).toBe(0);
    expect(await tg.start(TOKEN.replace("AAE", "BBB"))).toMatchObject({ ok: false, err: expect.stringMatching(/token/) });
    expect(fs.existsSync(file)).toBe(false);
    expect(tg.state()).toEqual({ step: "none" });
  });

  it("waits for a Start, shows who it was, and counts only once you say it is you", async () => {
    const { tg, t, file } = setUp();
    expect(await tg.start(TOKEN)).toEqual({ ok: true, bot: "my_percy_bot" });
    expect(tg.state()).toMatchObject({ step: "waiting", bot: "my_percy_bot" });
    expect(tg.to()).toBeNull();
    t.start(42, "Ada", { username: "ada" });
    await until(() => tg.state().step === "found");
    expect(tg.state()).toEqual({ step: "found", bot: "my_percy_bot", name: "Ada (@ada)" });
    expect(tg.to()).toBeNull();
    expect((await tg.send("too early")).ok).toBe(false);
    expect(tg.yes()).toBe(true);
    expect(tg.state()).toMatchObject({ step: "on", to: { bot: "my_percy_bot", name: "Ada (@ada)" } });
    // (The token is on the disk only sealed.)
    expect(fs.readFileSync(file, "utf8")).not.toContain(TOKEN);
  });

  it("goes on waiting when it wasn't you", async () => {
    const { tg, t } = setUp();
    await tg.start(TOKEN);
    t.start(13, "Stranger");
    await until(() => tg.state().step === "found");
    tg.no();
    expect(tg.state().step).toBe("waiting");
    t.start(42, "Ada");
    await until(() => tg.state().step === "found");
    expect(tg.state()).toMatchObject({ name: "Ada" });
  });

  it("the app closed before anyone pressed Start: the token isn't left behind", async () => {
    const { tg, file, make } = setUp();
    await tg.start(TOKEN);
    expect(fs.existsSync(file)).toBe(true);
    tg.stop();
    expect(make().state()).toEqual({ step: "none" });
    expect(fs.existsSync(file)).toBe(false);
  });
  it("is still there after a restart, and gone once removed", async () => {
    const { tg, t, make, file } = setUp();
    await tg.start(TOKEN);
    t.start(42, "Ada");
    await until(() => tg.state().step === "found");
    tg.yes();
    const again = make();
    expect(again.to()).toMatchObject({ name: "Ada" });
    again.remove();
    expect(again.state()).toEqual({ step: "none" });
    expect(fs.existsSync(file)).toBe(false);
    expect(make().to()).toBeNull();
  });
});

describe("sending", () => {
  const ready = async () => {
    const s = setUp();
    await s.tg.start(TOKEN);
    s.t.start(42, "Ada");
    await until(() => s.tg.state().step === "found");
    s.tg.yes();
    return s;
  };
  it("goes to the one who said it is them, with the kept token", async () => {
    const { tg, t } = await ready();
    expect(await tg.send("Lunch is ready")).toEqual({ ok: true });
    const sent = t.calls.filter((c) => c.method === "sendMessage");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ token: TOKEN, body: { chat_id: 42, text: "Lunch is ready" } });
  });
  it("says so when it didn't get there, without the token in the reason", async () => {
    const { tg, t } = await ready();
    t.off(true);
    const r = await tg.send("hello");
    expect(r.ok).toBe(false);
    expect(r.err).toBeTruthy();
    expect(r.err).not.toContain(TOKEN);
  });
});
