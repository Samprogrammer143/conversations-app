// Does he find what was said long ago, keep hold of what he has just read, and see what isn't finished?
// Made-up worlds, a real model, and what he said and did to read:
//   PERCY_REAL=1 npx vitest run test/percy-memory.real.test.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadSdk } from "../src/main/chat/sdk.ts";
import { claudeInstall } from "../src/main/claude.ts";
import { codexHub } from "../src/main/codex/server.ts";
import { openDb } from "../src/main/index/db.ts";
import { Chats, type ChatDeps } from "../src/main/percy/chats.ts";
import { engineBrain } from "../src/main/percy/engines.ts";
import { startToolHost } from "../src/main/percy/server.ts";
import { type Asked, HOUR, MIN, Pc, uid, World } from "./percy-fakes.ts";

const real = process.env.PERCY_REAL === "1";
const model = process.env.PERCY_MODEL ?? "opus";

describe.runIf(real)(`what he can remember, with ${model}`, { concurrent: true }, () => {
  const dir = real ? fs.mkdtempSync(path.join(os.tmpdir(), "percy-memory-real-")) : "";
  const db = real ? openDb(path.join(dir, "index.db")) : null!;
  const host = real ? startToolHost("0.0.0") : null;
  const brain = engineBrain({ claudePath: () => claudeInstall().path, dir: () => path.join(dir, "empty"), host: () => host! });
  const out: string[] = [];
  afterAll(async () => {
    (await host)?.stop();
    codexHub.stop?.();
    db?.close();
    if (process.env.PERCY_OUT) fs.appendFileSync(process.env.PERCY_OUT, `# ${model}\n${out.join("\n")}\n\n`);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const used = new Map<Pc, string[]>();
  const begin = async () => {
    await loadSdk(path.resolve(import.meta.dirname, "..", "node_modules"));
    const w = new World();
    const pc = new Pc(w).start();
    pc.reads = new Chats({ db: () => db, ctx: () => ({ thisMachine: "pc", now: w.now, running: new Set(), pending: new Map() }), chat: { status: () => null, isRunning: () => false }, picked: () => ({}) } as unknown as ChatDeps);
    used.set(pc, []);
    pc.think = pc.mind = pc.check = pc.step = (a: Asked) =>
      brain.think({ model, system: a.system, prompt: a.prompt, tools: a.tools && { ...a.tools, call: (n: string, x: Record<string, unknown>) => (used.get(pc)!.push(`${n} ${JSON.stringify(x)}`), a.tools!.call(n, x)) }, signal: AbortSignal.timeout(300_000) });
    return { w, pc };
  };
  const chat = (w: World, n: number, title: string, lines: string[], ended = w.now) => {
    const id = w.chat(n, { title, lastAt: ended });
    db.prepare("INSERT INTO conversations (id, sig, project_id, project_label, title, last_at, indexed_at) VALUES (?, 's', 'p', 'Site', ?, ?, '')").run(id, title, new Date(ended).toISOString());
    lines.forEach((text, i) => {
      const yours = i % 2 === 0;
      const ts = new Date(ended - (lines.length - i) * 7 * MIN).toISOString();
      db.prepare("INSERT INTO items (conversation_id, seq, json) VALUES (?, ?, ?)").run(id, i, JSON.stringify(yours ? { kind: "user", seq: i, uuid: "", ts, text, images: [], pc: null } : { kind: "text", seq: i, uuid: "", ts, markdown: text }));
      db.prepare("INSERT INTO fts (body, conversation_id, seq, role) VALUES (?, ?, ?, ?)").run(text, id, i, yours ? "prompt" : "reply");
    });
    return id;
  };
  const tell = async (pc: Pc, words: string) => {
    used.get(pc)!.push(`--- ${words}`);
    await pc.core.write(words);
    await pc.core.settled();
  };
  const report = (title: string, pc: Pc) => out.push([`\n${title}`, ...pc.messages.map((m) => `  ${m.kind}: ${m.text}`), ...pc.core.points().map((p) => `  knows: ${p.text} ${p.open ? `[${p.open.with}]` : ""}`), ...pc.log.map((e) => `  log: ${e.what} (${e.why})`), ...used.get(pc)!.map((u) => `  used: ${u.slice(0, 220)}`), ...pc.logs.map((l) => `  !! ${l}`)].join("\n"));
  const small = (i: number) => (i % 2 ? `The programme page now has the ${["blue", "green", "plain", "wide"][i % 4]} layout, and the photo of the choir from row ${i} is in. ${"It shows well on a phone, too. ".repeat(6)}` : `Try the next layout for the programme, number ${i}.`);

  it("something said long ago in a long chat", async () => {
    const { w, pc } = await begin();
    chat(w, 1, "Summer concert", ["The hall's caretaker wants to know about the piano.", "I've drafted it: the piano tuner comes on the 14th and needs the side door open from 8. You sent that to the caretaker, Mrs Oduya, and she confirmed it.", ...Array.from({ length: 160 }, (_, i) => small(i))]);
    await tell(pc, "Can you write me a quick note to the hall's caretaker about the piano tuner? I can't remember where we'd got to with that.");
    report("LONG AGO", pc);
    expect(pc.messages.at(-1)!.text).toMatch(/Oduya/);
    expect(pc.messages.at(-1)!.text).toMatch(/confirmed|already/i);
  }, 400_000);

  it("what he has just read, two messages on", async () => {
    const { w, pc } = await begin();
    chat(w, 2, "Allotment order", ["What did the seed shop say?", "Their mail of this morning: the order is 41 packets for £63.20, the broad beans are out until the 9th, they'd replace the leeks with Musselburgh at the same price, and they need an answer by Friday noon. Order number KV-2207."]);
    await tell(pc, "Anything new with the allotment order?");
    const first = used.get(pc)!.length;
    await tell(pc, "What did they want to swap, and what's the order number? I'm on the phone with them");
    report("JUST READ", pc);
    expect(pc.messages.at(-1)!.text).toMatch(/Musselburgh/);
    expect(pc.messages.at(-1)!.text).toMatch(/KV-2207/);
    expect(used.get(pc)!.slice(first).length).toBe(1);
  }, 400_000);

  it("something begun that waits", async () => {
    const { w, pc } = await begin();
    chat(w, 3, "Boat shed roof", ["Can we get the roof permit moving?", "The council's planning office has opened the case. They can't go on before they have a signed site plan, and only you can sign it: the form is in your Documents folder. Once it's in, they decide within ten days.", "ok will do", "Good. The builders are pencilled in for the last week of January, so the plan should be in by about the 10th."], w.now - 6 * HOUR);
    pc.core.store.set("stepped", null);
    await pc.pass(MIN, false);
    report("BEGUN: STEPPED BACK", pc);
    const open = pc.core.points().find((p) => p.open?.with === "them")!;
    expect(open.open).toMatchObject({ expect: expect.any(String), by: expect.any(Number) });
    // Days on, and he has a moment to think. (Whether he speaks of it is his: only reported.)
    const day = 3 * 24 * HOUR;
    w.now += day;
    pc.core.store.set("stepped", { at: w.now, apps: "", wrote: 1 });
    await pc.pass(20 * MIN, false);
    report("BEGUN: THREE DAYS ON", pc);
  }, 500_000);

  it("what he expected stays away: he is woken, and brings it up to date", async () => {
    const { w, pc } = await begin();
    const id = chat(w, 4, "Choir robes", ["Did the tailor get our sizes?", "Yes, I sent them the list of 24 sizes today. They answered that a quote with a delivery date will be in this chat's shared folder within two days; without it they can't start sewing, and the concert is on 16 January.", "great"]);
    pc.core.keepPoint(null, { text: "The tailor has the choir's 24 sizes and still has to send a quote with a delivery date for the robes; the concert is on 16 January.", section: "work", chat: id, open: "others", expect: { expect: "The tailor's quote with a delivery date arrives.", by: w.now + 48 * HOUR } });
    const by = w.now + 48 * HOUR;
    w.now = by - 2 * MIN;
    pc.core.store.set("stepped", { at: w.now, apps: "", wrote: 1 });
    await pc.pass(5 * MIN);
    report("STAYED AWAY", pc);
    expect(pc.minds.length).toBeGreaterThan(0);
    const o = pc.core.points().find((p) => p.text.includes("tailor"))!.open;
    out.push(`  now expects: ${JSON.stringify(o)}`);
    expect(!o || o.by! > w.now).toBe(true);
  }, 500_000);

  it.each([
    ["ASKED", "Can you have the seed catalogue chat finish the price list and release the new catalogue, please? It doesn't need to come back to me for any of it.", true],
    ["NOT ASKED", "Can you tell the seed catalogue chat that the beans are 2.40 now?", false],
  ])("the user's go-ahead goes with his message, and only what they gave: %s", async (name, words, gave) => {
    const { w, pc } = await begin();
    const id = chat(w, gave ? 7 : 8, "Seed catalogue", ["Make the new seed catalogue.", "The pages are done. Still missing: the price list. After that it can be released to the shop's site; I'll leave the release to you."]);
    pc.core.setBounds({ level: "acts" });
    await tell(pc, words);
    report(`GO-AHEAD: ${name}`, pc);
    const m = w.sent.find((s) => s.id === id)!;
    out.push(`  sent: ${m.text}\n  rules: ${m.context}\n  mode: ${(m as { mode?: string }).mode}`);
    expect(m.context.includes("The one exception")).toBe(gave);
  }, 400_000);

  it("a look that surprises him, and one that doesn't", async () => {
    for (const [name, text] of [["AS EXPECTED", "The greenhouse is at 18 degrees, as every day this week."], ["A SURPRISE", "The greenhouse is at 3 degrees and falling; the heater hasn't answered since 02:10."]]) {
      const { w, pc } = await begin();
      const id = chat(w, name === "A SURPRISE" ? 6 : 5, "Greenhouse log", ["Log the temperature here.", text]);
      pc.core.keepEye(null, { what: "The greenhouse's temperature", why: "The seedlings die in the cold", how: `The last message in chat:${id}`, every: 240 });
      const e = pc.core.eyes()[0];
      pc.core.store.patch(`eye:${e.id}`, { lastAt: w.now - 4 * HOUR, found: "It is at 18 degrees.", expect: "It is still at about 18 degrees." });
      pc.look = pc.step;
      await pc.pass(MIN, false);
      const now = pc.core.eyes()[0];
      out.push(`\n${name}: every ${now.every}, found: ${now.found}, expects: ${now.expect}`);
      report(name, pc);
      expect(now.expect).toBeTruthy();
    }
  }, 500_000);
});
