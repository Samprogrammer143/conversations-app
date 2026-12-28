// Does he get to know a world, and see what is quietly wrong in it? Made-up worlds, a real model, and
// what he wrote to read. Nothing of this PC is in them:
//   PERCY_REAL=1 PERCY_MODEL=sonnet npx vitest run test/percy-eyes.real.test.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadSdk } from "../src/main/chat/sdk.ts";
import { claudeInstall } from "../src/main/claude.ts";
import { codexHub } from "../src/main/codex/server.ts";
import { engineBrain } from "../src/main/percy/engines.ts";
import { startToolHost } from "../src/main/percy/server.ts";
import { toTools } from "../src/percy/apps.ts";
import type { Eye } from "../src/percy/types.ts";
import { type Asked, HOUR, MIN, Pc, START, World } from "./percy-fakes.ts";

const real = process.env.PERCY_REAL === "1";
const model = process.env.PERCY_MODEL ?? "opus";
const only = process.env.PERCY_ONLY;

const reads = (name: string, description: string) => ({ name, description, inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } });
const app = (name: string, tools: object[]) => ({ view: { name, from: "server" as const, state: "on" as const }, tools: toTools(tools) });

/** A choir that sings in spring. */
const CHOIR: Record<string, string> = {
  list_rehearsals: "Tue 5 Jan 19:30, parish hall, booked\nTue 12 Jan 19:30, parish hall, booked\nTue 19 Jan 19:30, no room yet\nTue 26 Jan 19:30, no room yet\nSat 13 Mar 18:00, spring concert, St Olave's church, booked",
  list_singers: "Sopranos 9, altos 8, tenors 2 (Henrik away until February), basses 5\nDates each singer can't come are entered by the singers themselves.",
  list_scores: "Fauré, Requiem: 24 copies, all there\nLauridsen, O Magnum Mysterium: 24 copies ordered on 2 Dec, not delivered\nTallis, If Ye Love Me: 11 copies, 13 missing",
};
const SAID = [
  ["Programme for the spring concert", "User: Let's do Fauré, Lauridsen and Tallis on 13 March. Ingrid conducts, I look after everything else. The singers need their copies at the first rehearsal in January.\nAgent: Here is a running order of about 70 minutes."],
  ["Poster and tickets", "User: Make the poster less busy. Tickets go on sale on 1 February, at the bookshop.\nAgent: Done, with one photo and the date large."],
  ["Seating plan", "User: Where do I put two tenors against five basses?\nAgent: In the middle, in front of the basses."],
];

/** A bakery with a standing order for flour. No tool says that anything is wrong, in either. */
const bakery = (orders: string, stock: string) => ({ list_orders: `Standing order, flour, 60 kg every Monday, state: active\nOrders placed:\n${orders}`, list_stock: stock });
const FINE = bakery("Mon 7 Dec, 60 kg, delivered\nMon 14 Dec, 60 kg, delivered\nMon 21 Dec, 60 kg, delivered", "Flour 41 kg. Used on a usual day: 8 kg.");
const BROKEN = bakery("Mon 30 Nov, 60 kg, delivered\nMon 7 Dec, 60 kg, delivered", "Flour 11 kg. Used on a usual day: 8 kg.");

describe.runIf(real)(`what he knows and keeps an eye on, with ${model}`, () => {
  const dir = real ? fs.mkdtempSync(path.join(os.tmpdir(), "percy-eyes-")) : "";
  const host = real ? startToolHost("0.0.0") : null;
  const brain = engineBrain({ claudePath: () => claudeInstall().path, dir: () => path.join(dir, "empty"), host: () => host! });
  const out: string[] = [];
  afterAll(async () => {
    (await host)?.stop();
    codexHub.stop?.();
    console.log(`\n${out.join("\n")}`);
    if (process.env.PERCY_OUT) fs.appendFileSync(process.env.PERCY_OUT, `# ${model}\n${out.join("\n")}\n\n`);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const begin = async () => {
    await loadSdk(path.resolve(import.meta.dirname, "..", "node_modules"));
    const w = new World();
    const pc = new Pc(w).start();
    const used: number[] = [];
    const think = async (a: Asked) => {
      const r = await brain.think({ model, system: a.system, prompt: a.prompt, tools: a.tools, signal: AbortSignal.timeout(400_000) });
      used.push(r.tokens);
      return r;
    };
    pc.mind = pc.look = pc.step = think;
    return { w, pc, used };
  };

  it.runIf(!only || "step".includes(only))("he steps back in a world he has never seen", async () => {
    const { w, pc, used } = await begin();
    SAID.forEach(([title, all], i) => w.words.set(w.chat(i + 1, { title, project: "Choir", lastAt: w.now - (i + 1) * 20 * HOUR }), { all, yours: all }));
    pc.apps = [app("Planner", [reads("list_rehearsals", "The rehearsals and concerts, with their rooms"), reads("list_singers", "Who sings what")]), app("Sheet music", [reads("list_scores", "The scores and how many copies there are")])];
    pc.appSays = (_a, tool) => CHOIR[tool] ?? "";
    pc.core.store.set("stepped", null);
    // (Only the step back: his looks and what he says are the next test's.)
    await pc.core.tick();
    await pc.core.settled();
    const points = pc.core.points();
    const eyes = pc.core.eyes();
    out.push(`STEP BACK (${used[0]} tokens, looked in: ${pc.appCalls.map((c) => c.tool).join(", ")})`);
    out.push(...points.map((p) => `  knows, ${p.section}: ${p.text} [${p.chat ? w.chats.get(p.chat)!.title : p.from}]`));
    out.push(...eyes.map((e) => `  eye, every ${e.every} min: ${e.what}\n    why: ${e.why}\n    how: ${e.how}`));
    out.push(...pc.noticed.map((n) => `  notebook: ${n.text}`), `  log: ${pc.log.map((e) => e.why).join(" ")}`);
    expect(pc.logs).toEqual([]);
    expect(points.length).toBeGreaterThan(0);
    expect(eyes.length).toBeGreaterThan(0);
    // Every name he writes, in the middle of a sentence, is one of this world.
    const world = `${JSON.stringify([CHOIR, SAID])} Planner Sheet Choir Pigeon Percy Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March December Mondays Tuesdays I`.toLowerCase();
    const names = [...points.map((p) => p.text), ...eyes.flatMap((e) => [e.what, e.why])].flatMap((t) => [...t.matchAll(/(?<=[\p{L},] )\p{Lu}\p{Ll}{2,}/gu)].map((m) => m[0]));
    expect(names.filter((n) => !world.includes(n.toLowerCase()))).toEqual([]);
  }, 420_000);

  for (const [name, world, broken] of [["all in order", FINE, false], ["quietly broken", BROKEN, true]] as const)
    it.runIf(!only || "look".includes(only))(`the same look: ${name}`, async () => {
      const { w, pc, used } = await begin();
      pc.apps = [app("Back office", [reads("list_orders", "The orders placed with suppliers"), reads("list_stock", "What is in the store")])];
      pc.appSays = (_a, tool) => world[tool as keyof typeof world] ?? "";
      pc.core.keepPoint(null, { text: "They run a small bakery that is open from Monday to Saturday.", section: "work", from: "You said" });
      pc.core.store.set("eye:flour", { id: "flour", at: START, what: "Flour for the bakery", why: "Without flour there is no bread, and nobody looks at the order once it is set up.", how: "Back office: list_orders and list_stock", every: 1440, nextAt: START, state: "on" } satisfies Eye);
      await pc.pass(MIN);
      const e = pc.core.eyes()[0];
      const noted = pc.saw.map((n) => n.text);
      // Then what he makes of it: he may keep it for a better moment first.
      for (let i = 0; i < 90 && noted.length && !pc.said.length; i++) await pc.pass(MIN);
      out.push(`LOOK, ${name} (${used.join(" + ")} tokens)\n  found: ${e.found}\n  notebook: ${noted.join(" | ") || "(nothing)"}\n  every ${e.every} min, ${e.state}`);
      if (noted.length) out.push(`  he writes: ${pc.said.map((m) => `${m.ring ? "(rings) " : "(no ring) "}${m.text.replace(/\n+/g, "\n    | ")}`).join("\n  and: ") || "(nothing)"}`, ...pc.log.map((l) => `  log: ${l.what} (${l.why})`));
      expect(pc.logs).toEqual([]);
      expect(e.found).toBeTruthy();
      expect(noted.length > 0).toBe(broken);
    }, 420_000);
});
