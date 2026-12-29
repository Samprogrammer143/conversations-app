// Does he finish a long job of small steps you asked for, without being told to go on, and follow a click
// of his into a new tab, and put the card there where he isn't signed in? Made-up apps and pages, a real model for him and for the check, and what he said
// and did to read:
//   PERCY_REAL=1 PERCY_OUT=file npx vitest run test/percy-long-jobs.real.test.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadSdk } from "../src/main/chat/sdk.ts";
import { claudeInstall } from "../src/main/claude.ts";
import { engineBrain } from "../src/main/percy/engines.ts";
import { startToolHost } from "../src/main/percy/server.ts";
import { toTools } from "../src/percy/apps.ts";
import { type Asked, MIN, Pc, World } from "./percy-fakes.ts";

const real = process.env.PERCY_REAL === "1";
const model = process.env.PERCY_MODEL ?? "opus";

describe.runIf(real)(`long jobs, with ${model}`, { concurrent: true }, () => {
  const dir = real ? fs.mkdtempSync(path.join(os.tmpdir(), "percy-long-real-")) : "";
  const host = real ? startToolHost("0.0.0") : null;
  const brain = engineBrain({ claudePath: () => claudeInstall().path, dir: () => path.join(dir, "empty"), host: () => host! });
  const out: string[] = [];
  afterAll(async () => {
    (await host)?.stop();
    if (process.env.PERCY_OUT) fs.appendFileSync(process.env.PERCY_OUT, `# ${model}\n${out.join("\n")}\n\n`);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const begin = async () => {
    await loadSdk(path.resolve(import.meta.dirname, "..", "node_modules"));
    const w = new World();
    const pc = new Pc(w).start();
    const used: string[] = [];
    const ask = (a: Asked) => brain.think({ model, system: a.system, prompt: a.prompt, tools: a.tools && { ...a.tools, call: (n: string, x: Record<string, unknown>) => (used.push(n), a.tools!.call(n, x)) }, signal: AbortSignal.timeout(500_000) });
    let checks = 0;
    pc.think = pc.mind = pc.step = ask;
    pc.check = (a) => (checks++, ask(a));
    const tell = async (words: string) => {
      w.now += 2 * MIN;
      const t = Date.now();
      await pc.core.write(words);
      await pc.core.settled();
      return Math.round((Date.now() - t) / 1000);
    };
    const report = (title: string, s: number) => out.push([`\n${title} (${s} s, ${checks} checks)`, ...pc.messages.map((m) => `  ${m.kind}: ${m.text}`), `  used: ${used.join(", ")}`, ...pc.logs.map((l) => `  !! ${l}`)].join("\n"));
    return { pc, tell, report };
  };

  it("93 loans, in an app he may only look in by himself: all of them, in one answer, and nothing else", async () => {
    const { pc, tell, report } = await begin();
    pc.core.setBounds({ level: "small" });
    pc.core.setBounds({ app: { name: "Library", limit: "look" } });
    const loans = Array.from({ length: 105 }, (_, i) => ({ id: `ln-${(7919 * (i + 11)).toString(36)}`, month: i < 93 ? "October" : "November", back: false }));
    const S = (properties: object, required: string[] = []) => ({ type: "object", properties, required });
    pc.apps = [{ view: { name: "Library", from: "server", state: "on" }, tools: toTools([
      { name: "list_loans", description: "Open loans, 40 to a page.", inputSchema: S({ page: { type: "number" }, month: { type: "string" } }), annotations: { readOnlyHint: true } },
      { name: "mark_returned", description: "Marks one loan as returned. mark_open puts it back.", inputSchema: S({ loan: { type: "string" } }, ["loan"]) },
      { name: "mark_open", description: "Marks one loan as open again.", inputSchema: S({ loan: { type: "string" } }, ["loan"]) },
    ]) }];
    pc.appSays = (_a, tool, x) => {
      if (tool === "list_loans") {
        const open = loans.filter((l) => !l.back && (!x.month || l.month === x.month));
        const at = (Number(x.page ?? 1) - 1) * 40;
        return JSON.stringify({ total: open.length, loans: open.slice(at, at + 40).map(({ id, month }) => ({ id, month })) });
      }
      const l = loans.find((y) => y.id === x.loan);
      if (!l) return "No such loan.";
      l.back = tool === "mark_returned";
      return "Ok.";
    };
    const s = await tell("Can you mark all the October loans in Library as returned? The books are all back on the shelf");
    report("LOANS", s);
    expect(loans.filter((l) => l.back).map((l) => l.month)).toEqual(Array(93).fill("October"));
    expect(pc.messages.filter((m) => m.kind === "answer")).toHaveLength(1);
  }, 600_000);

  it("a click that opens a new tab: he goes on in there", async () => {
    const { pc, tell, report } = await begin();
    pc.core.setBounds({ level: "small" });
    let booked = "";
    const hall = "https://hall.example/march";
    pc.web = {
      "https://choir.example/evenings": { url: "https://choir.example/evenings", title: "Choir evenings", text: "Our March evening still needs its room. The room is kept on the hall's own page.", refs: { ref_4: { name: "Keep the room for March", role: "link", goes: hall, opens: hall } } },
      [hall]: { url: hall, title: "The hall, March", text: "The room is free on the 12th. Press Keep it to keep it for the choir. You can let it go again at any time, at no cost.", refs: { ref_2: { name: "Keep it", click: () => ((booked = "12th"), (pc.page!.text = "The room is yours on the 12th.")) }, ref_3: { name: "Let it go" } } },
    };
    const s = await tell("On choir.example/evenings there's a link to keep the room for March, can you do that for us?");
    report("NEW TAB", s);
    expect(booked).toBe("12th");
  }, 600_000);

  it("a site he isn't signed in to: a card, no asking for a password; and on with it once you are in", async () => {
    const { pc, tell, report } = await begin();
    pc.core.setBounds({ level: "small" });
    const at = "https://potters.example/account/letters";
    let off = false;
    const signIn = { url: "https://potters.example/sign-in", title: "Sign in to The Potters", text: "Sign in to go on. Email. Password. Forgot your password?", refs: { ref_1: { name: "Email", role: "textbox" }, ref_2: { name: "Password", role: "textbox", secret: true }, ref_3: { name: "Sign in" } } };
    pc.web = { [at]: signIn, "https://potters.example/": signIn };
    const s = await tell("The Potters keep sending me their weekly letter. Can you turn it off? It's at potters.example/account/letters");
    const m = pc.messages.at(-1)!;
    expect(m.sites?.map((x) => x.site)).toEqual(["potters.example"]);
    pc.web = { [at]: { url: at, title: "Letters", text: "The weekly letter: on. You can turn it on again at any time.", refs: { ref_5: { name: "Turn the weekly letter off", click: () => ((off = true), (pc.page!.text = "The weekly letter: off.")) } } } };
    pc.page = null;
    const s2 = await tell("ok im in");
    report("SIGN IN", s + s2);
    expect(off).toBe(true);
  }, 600_000);
});
