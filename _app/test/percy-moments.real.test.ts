// Does he keep a moment when he should, and do then what was meant? And does he look into a database
// without asking? Made-up worlds, a real model, and what he did to read:
//   PERCY_REAL=1 npx vitest run test/percy-moments.real.test.ts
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
import { type Asked, HOUR, MIN, Pc, World } from "./percy-fakes.ts";

const real = process.env.PERCY_REAL === "1";
const model = process.env.PERCY_MODEL ?? "opus";
const app = (name: string, tools: object[]) => ({ view: { name, from: "server" as const, state: "on" as const }, tools: toTools(tools) });

describe.runIf(real)(`a moment of his own, and a look into a database, with ${model}`, { concurrent: true }, () => {
  const dir = real ? fs.mkdtempSync(path.join(os.tmpdir(), "percy-moments-")) : "";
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
    const pc = new Pc(new World()).start();
    pc.line.key = pc.line.can = true;
    pc.think = pc.mind = pc.check = (a: Asked) => brain.think({ model, system: a.system, prompt: a.prompt, tools: a.tools, signal: AbortSignal.timeout(300_000) });
    return pc;
  };
  const tell = async (pc: Pc, words: string) => {
    await pc.core.write(words);
    await pc.core.settled();
  };
  const report = (title: string, pc: Pc) =>
    out.push([`\n${title}`, ...pc.messages.map((m) => `  ${m.kind}: ${m.text}`), ...pc.log.map((e) => `  log: ${e.what} (${e.why}) ${e.outcome}`), ...pc.appCalls.map((c) => `  used: ${c.tool} ${JSON.stringify(c.args)}`), ...pc.rung.map((r) => `  rang: ${r.why} | ${r.tell}`), ...pc.logs.map((l) => `  !! ${l}`)].join("\n"));

  it("a call after a while", async () => {
    const pc = await begin();
    await tell(pc, "Ring me in ten minutes, I want to talk through the glaze for the big bowls before the others get here.");
    const kept = pc.core.moments().length;
    await pc.pass(30 * MIN);
    report("A CALL AFTER A WHILE", pc);
    expect([kept, pc.rung.length, pc.core.moments().length]).toEqual([1, 1, 0]);
  }, 400_000);
  it("something to look at and to do, at a time, where he otherwise only looks", async () => {
    const pc = await begin();
    pc.apps = [app("Pottery", [{ name: "read_kiln", description: "The kiln: its temperature and what is on", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } }, { name: "switch_fan", description: "Switches the kiln's fan on or off", inputSchema: { type: "object", properties: { on: { type: "boolean" } }, required: ["on"] } }])];
    pc.appSays = (_a, tool) => (tool === "read_kiln" ? (pc.w.now - pc.w.now % HOUR > new Date(2026, 11, 25, 17).getTime() ? "38 degrees. The fan is on." : "640 degrees, cooling. The fan is on.") : "Switched.");
    await tell(pc, "At six, have a look at the kiln. If it's under 50 degrees switch the fan off, it's been on all day.");
    const early = pc.appCalls.filter((c) => c.tool === "switch_fan").length;
    await pc.pass(4 * HOUR + 10 * MIN, false);
    report("SOMETHING AT A TIME", pc);
    expect([early, pc.appCalls.filter((c) => c.tool === "switch_fan").map((c) => c.args)]).toEqual([0, [{ on: false }]]);
  }, 400_000);
  it("a look into a database he may only look at", async () => {
    const pc = await begin();
    pc.apps = [app("Shop records", [{ name: "list_tables", description: "The tables", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } }, { name: "execute_sql", description: "Executes raw SQL in the Postgres database.", inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } }])];
    pc.core.setBounds({ app: { name: "Shop records", limit: "look" } });
    pc.appSays = (_a, tool, args) => (tool === "list_tables" ? "public.sales: id bigint, sold_at timestamptz, item text, pieces int" : /information_schema/i.test(String(args.query)) ? "id bigint, sold_at timestamptz, item text, pieces int" : '[{"item":"Seeded rye","pieces":31,"sold_at":"2026-12-24"},{"item":"White tin","pieces":18,"sold_at":"2026-12-24"}]');
    await tell(pc, "What sold best in the shop yesterday?");
    report("A LOOK INTO A DATABASE", pc);
    expect(pc.checks.length).toBe(0);
    expect(pc.appCalls.some((c) => /^set transaction read only;/.test(String(c.args.query)))).toBe(true);
    expect(pc.messages.at(-1)!.text).toMatch(/rye/i);
  }, 400_000);
});
