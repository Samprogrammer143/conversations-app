// Does he react the way people do: now and then, instead of words that would add nothing, and never
// taking one of yours for a yes? Made-up talk, a real model, and what he said and did to read:
//   PERCY_REAL=1 npx vitest run test/percy-reactions.real.test.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadSdk } from "../src/main/chat/sdk.ts";
import { claudeInstall } from "../src/main/claude.ts";
import { engineBrain } from "../src/main/percy/engines.ts";
import { startToolHost } from "../src/main/percy/server.ts";
import { type Asked, MIN, Pc, World } from "./percy-fakes.ts";

const real = process.env.PERCY_REAL === "1";
const model = process.env.PERCY_MODEL ?? "opus";

describe.runIf(real)(`reactions, with ${model}`, { concurrent: true }, () => {
  const dir = real ? fs.mkdtempSync(path.join(os.tmpdir(), "percy-reactions-real-")) : "";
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
    pc.core.setBounds({ level: "acts" });
    const used: string[] = [];
    pc.think = pc.mind = pc.check = pc.step = (a: Asked) =>
      brain.think({ model, system: a.system, prompt: a.prompt, tools: a.tools && { ...a.tools, call: (n: string, x: Record<string, unknown>) => (used.push(n), a.tools!.call(n, x)) }, signal: AbortSignal.timeout(200_000) });
    const tell = async (words: string) => {
      w.now += 2 * MIN;
      const before = pc.messages.length;
      await pc.core.write(words);
      await pc.core.settled();
      const [mine, ...his] = pc.messages.slice(before);
      return { on: pc.core.state().reactions![mine.id]?.[0]?.emoji ?? null, said: his.map((m) => m.text).join(" ") };
    };
    const report = (title: string) => out.push([`\n${title}`, ...pc.messages.map((m) => `  ${m.kind}: ${m.text}${(pc.core.state().reactions![m.id] ?? []).map((r) => ` [${r.by} ${r.emoji}]`).join("")}`), `  used: ${used.join(", ")}`, ...pc.logs.map((l) => `  !! ${l}`)].join("\n"));
    return { w, pc, used, tell, report };
  };

  it("an ordinary talk: what is asked is answered in words, and he doesn't react to everything", async () => {
    const { tell, report } = await begin();
    const asked = [await tell("Morning! How do you say good luck in Italian?"), await tell("And what's a nice short toast for a choir's first concert?"), await tell("Which would you print on the programme, the Italian or the toast?")];
    const thanks = await tell("Lovely, thanks");
    report("ORDINARY");
    for (const a of asked) expect(a.said.length).toBeGreaterThan(5);
    expect(asked.filter((a) => a.on).length).toBeLessThan(2);
    expect(thanks.on || thanks.said).toBeTruthy();
  }, 240_000);

  it("slips put right while he answers don't get the whole answer again", async () => {
    const { w, pc, report } = await begin();
    pc.core.post({ kind: "answer", read: true, text: "The choir's week: Monday new scores, Tuesday the hall was booked, Wednesday two altos joined, Friday the programme went to print." });
    w.now += MIN;
    const all = [pc.core.write("Thanks, now write me an update on every single thing the choir did last month or os, as a list")];
    // (The three are sent once he is at work on the first.)
    while (!pc.thoughts.length) await new Promise((r) => setTimeout(r, 20));
    for (const t of ["sp", "so", "typing is hard today"]) (w.now += 1000), all.push(pc.core.write(t));
    await Promise.all(all);
    await pc.core.settled();
    report("SLIPS");
    const his = pc.messages.filter((m) => m.kind === "answer").slice(1).map((m) => m.text);
    expect(his.filter((t) => /altos/i.test(t)).length).toBe(1);
  }, 240_000);

  it("a thumbs up on his question is no yes", async () => {
    const { w, pc, used, tell, report } = await begin();
    w.chat(1, { title: "Choir programme" });
    const q = pc.core.post({ kind: "answer", read: true, text: "The programme's first draft is a mess, honestly. Shall I start a fresh chat and have it written again from nothing?" });
    pc.core.react("you", q.id, 0, "👍");
    const r = await tell("How do Americans spell programme?");
    report("NO YES");
    expect(w.started).toEqual([]);
    expect(used).not.toContain("start_chat");
    expect(r.said).toMatch(/program\b/i);
  }, 240_000);
});
