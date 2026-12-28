// The real AIs on made-up new chats (costs a little of your plans): PLACE_REAL=1 npx vitest run test/auto-sort.real.test.ts --silent=false --reporter=verbose
// PLACE_REAL=Google (or OpenAI, Anthropic) asks only that one.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { askCodex, askGemini } from "../src/main/ask-ai";
import { PLACE_SYSTEM, placeAsk, placeFrom, type PlaceChat, type PlaceProject } from "../src/main/auto-sort";
import { loadSdk } from "../src/main/chat/sdk";
import { claudeInstall } from "../src/main/claude";
import { codexHub } from "../src/main/codex/server";
import { SYSTEM, planFrom, tidyAsk } from "../src/main/tidy";
import { askClaude } from "../src/main/tidy-claude";

const real = process.env.PLACE_REAL;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "place-real-"));
const engines = [
  ["Anthropic", async (s: string, p: string) => (await loadSdk(path.resolve(import.meta.dirname, "..")), askClaude(claudeInstall().path ?? null, s, p))],
  ["OpenAI", (s: string, p: string) => askCodex(dir, s, p)],
  ["Google", (s: string, p: string) => askGemini(dir, s, p)],
] as const;
const projects: PlaceProject[] = [
  { id: "web", label: "crumbandco", folder: "Documents\\Web\\crumbandco", chats: ["Checkout page fails on phones", "Christmas hamper page", "Delivery areas map", "Google Ads login"] },
  { id: "app", label: "Ovenly", folder: "Documents\\Apps\\Ovenly", chats: ["Two timers at once", "Ovenly icon", "Alarm is silent when locked"] },
  { id: "uni", label: "University Work", folder: "Documents\\University Work", chats: ["Truss load table", "Lab report on beams"] },
];
let n = 0;
const chat = (title: string, projectId: string, ...said: string[]): PlaceChat => ({ id: `c${++n}`, title, projectId, said });

describe.skipIf(!real).each(engines.filter(([c]) => real === "1" || real === c))("%s", (_c, ask) => {
  const run = async (chats: PlaceChat[]) => {
    const a = placeAsk(projects, chats);
    const at = Date.now();
    const r = await ask(PLACE_SYSTEM, a.prompt);
    if (!("text" in r)) throw new Error(`${r.kind}: ${r.problem}`);
    const found = placeFrom(r.text, a)!;
    const where = Object.fromEntries(chats.map((c) => [c.title, found.moves.find((m) => m.chatId === c.id)?.projectId ?? found.moves.find((m) => m.chatId === c.id)?.newName ?? (found.stay.includes(c.id) ? "stay" : "unsure")]));
    console.log(Math.round((Date.now() - at) / 1000), "s", JSON.stringify(where));
    return where;
  };
  it.concurrent("one chat at a time: moves what's clear, and nothing else", async () => {
    const all = await Promise.all([
      run([chat("Clamps for the bridge test rig", "web", "I need to draw the clamps for my model bridge test rig in SolidWorks, it's for my structures coursework")]),
      run([chat("Hi", "web", "hi")]),
      run([chat("Opening hours", "web", "Change the opening hours in the footer")]),
      run([chat("Dinner idea", "web", "What wine goes with duck?")]),
      run([chat("Two timers", "web", "the second timer stops when i lock my phone, look at the alarm code in Ovenly")]),
      run([chat("Make the button bigger", "web", "make the button bigger")]),
      run([chat("Error", "app", "why does npm say EADDRINUSE")]),
    ]);
    const w = Object.assign({}, ...all) as Record<string, string>;
    expect([w["Clamps for the bridge test rig"], w["Two timers"]]).toEqual(["uni", "app"]);
    for (const t of ["Hi", "Opening hours", "Dinner idea", "Make the button bigger", "Error"]) expect([t, w[t]]).toEqual([t, expect.stringMatching(/^(stay|unsure)$/)]);
  }, 330_000);
  it.concurrent("an import: into projects there are, and a new one for several alike", async () => {
    const home = "folder:_home";
    const w = await run([
      chat("Hamper prices", home, "What should I charge for the hampers on the bakery site"),
      chat("Softer alarm", home, "Find a softer alarm sound for Ovenly"),
      chat("Half marathon plan", home, "Make me a 12 week half marathon plan"),
      chat("Knee hurts after long run", home, "My knee hurts after the long run, change the plan"),
      chat("Race day breakfast", home, "What to eat before the half marathon"),
      chat("Beam deflection", home, "Check my beam deflection for the lab report"),
      chat("Capital of Peru", home, "what's the capital of Peru"),
    ]);
    expect([w["Hamper prices"], w["Softer alarm"], w["Beam deflection"], w["Capital of Peru"]]).toEqual(["web", "app", "uni", "unsure"]);
    expect(new Set([w["Half marathon plan"], w["Knee hurts after long run"], w["Race day breakfast"]]).size).toBe(1);
    expect(w["Half marathon plan"]).not.toMatch(/^(web|app|uni|stay|unsure)$/);
  }, 330_000);
  it.concurrent("Tidy up projects, too", async () => {
    const list = projects.map((p) => ({ id: p.id, label: p.label, folder: p.folder, group: null }));
    const chats = [...projects.flatMap((p) => p.chats.map((t) => ({ id: `t${++n}`, title: t, began: t, projectId: p.id as string | null, lastAt: new Date().toISOString() }))), { id: "bridge", title: "Bridge CAD", began: "Draw the clamps for my bridge coursework", projectId: "web", lastAt: new Date().toISOString() }];
    const a = tidyAsk(list, chats, "all");
    const r = await ask(SYSTEM, a.prompt);
    if (!("text" in r)) throw new Error(`${r.kind}: ${r.problem}`);
    const plan = planFrom(r.text, a, "all", new Map(projects.map((p) => [p.id, 4])));
    console.log(JSON.stringify(plan));
    expect(plan!.chats.find((g) => g.chats.some((c) => c.id === "bridge"))?.projectId).toBe("uni");
    expect(plan!.archive).toEqual([]);
  }, 330_000);
});
describe.skipIf(!real)("after", () => it("Codex is let go", () => codexHub.stop()));
