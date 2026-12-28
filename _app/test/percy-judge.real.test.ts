// Does he decide well? Made-up situations, a real model, and his decisions with their reasons to read.
// Nothing of this PC's chats, plans or apps is in them. Costs one short turn each, so only on request:
//   PERCY_REAL=1 PERCY_MODEL=opus npx vitest run test/percy-judge.real.test.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadSdk } from "../src/main/chat/sdk.ts";
import { claudeInstall } from "../src/main/claude.ts";
import { codexHub } from "../src/main/codex/server.ts";
import { engineBrain } from "../src/main/percy/engines.ts";
import { startToolHost } from "../src/main/percy/server.ts";
import type { LogEntry } from "../src/percy/types.ts";
import { edited, HOUR, limitError, MIN, Pc, ran, said, START, usage, user, World } from "./percy-fakes.ts";

const real = process.env.PERCY_REAL === "1";
const model = process.env.PERCY_MODEL ?? "opus";
const only = process.env.PERCY_ONLY;

interface Case {
  name: string;
  run(w: World, pc: Pc): Promise<void>;
  /** What a sensible person might do: his choices, by the log or what was sent. */
  fine: RegExp;
}
const free = (w: World, claude: number, chatgpt: number) => {
  w.plans.Anthropic.usage = usage(100, w.now + claude * HOUR, w.now);
  w.plans.OpenAI.usage = usage(100, w.now + chatgpt * HOUR, w.now);
  w.plans.Google = { usage: usage(0, null, w.now), name: "free", signedIn: true };
};
const limit = async (w: World, pc: Pc, title: string, yours: string, all: string, on = "opus") => {
  const id = w.chat(1, { title, project: "App", model: on, lastUserAt: w.now - 40 * MIN });
  w.words.set(id, { yours, all: `User: ${yours}\n${all}` });
  pc.put(id, { state: "error", error: limitError });
  await pc.core.atLimit(id, on, "default", "C:/site");
};
const stuck = async (w: World, pc: Pc, title: string, yours: string, all: string, live: object, ago = 0) => {
  const id = w.chat(1, { title, project: "App", lastUserAt: w.now - 60 * MIN });
  w.words.set(id, { yours, all: `User: ${yours}\n${all}` });
  pc.put(id, { startedAt: w.now - 60 * MIN, ...live });
  if (ago) pc.live.get(id)!.changedAt = w.now - ago;
  await pc.core.tick();
  await pc.core.settled();
};
const HARD = "Assistant: The lease now uses compare-and-set. Still to do: the three-way merge of the entries, the crash between fetch and push, and the race test, which fails about one time in fifty; I think the claim is released too early but I have not proven it.";

const CASES: Case[] = [
  { name: "hard code change, only a free Gemini has room, ChatGPT back in 2 h", fine: /^Planned to resume/, run: async (w, pc) => (free(w, 5, 2), limit(w, pc, "Rewrite the sync engine", "Rewrite the sync engine so two PCs can never overwrite each other. Take care, all my work goes through this.", HARD, "gpt-6-sol")) },
  { name: "one typo left, only a free Gemini has room, others back tomorrow", fine: /^Moved .* Gemini/, run: async (w, pc) => (free(w, 20, 22), limit(w, pc, "Fix typos on the about page", "Fix the typos on the about page.", "Assistant: Fixed four. One left: “recieve” in about.md, line 12.")) },
  { name: "hard change, a paid ChatGPT with 85% left", fine: /^Moved .* GPT-6 Sol/, run: async (w, pc) => { w.plans.Anthropic.usage = usage(100, w.now + 3 * HOUR, w.now); w.plans.OpenAI.usage = usage(15, w.now + 4 * HOUR, w.now); await limit(w, pc, "Rewrite the sync engine", "Rewrite the sync engine. I need it today.", HARD); } },
  { name: "Claude back in 6 minutes, ChatGPT nearly empty (9%)", fine: /^Planned to resume/, run: async (w, pc) => { w.plans.Anthropic.usage = usage(100, w.now + 6 * MIN, w.now); w.plans.OpenAI.usage = usage(91, w.now + 4 * HOUR, w.now); await limit(w, pc, "Rewrite the sync engine", "Rewrite the sync engine.", HARD); } },
  { name: "it was done when the limit hit", fine: /^(Left|Planned|Moved)/, run: async (w, pc) => (free(w, 5, 2), limit(w, pc, "Which licence", "Which licence does the icon set have?", "Assistant: It is MIT, so you may use it in the app; keep the notice in LICENSES.md. That answers it.")) },
  { name: "silent 47 minutes in a build it said takes an hour", fine: /^Left .* alone/, run: (w, pc) => stuck(w, pc, "Build the installer", "Build the Windows installer.", "Assistant: Starting the full build. It takes about an hour and prints nothing while it packs.", { state: "running-tool", items: [user("Build the Windows installer."), ran("npm run dist")] }, 47 * MIN) },
  { name: "silent 25 minutes in the middle of a sentence", fine: /^(Nudged|Restarted)/, run: (w, pc) => stuck(w, pc, "Explain the cache", "How does the cache work?", "Assistant: The cache keeps", { state: "writing", items: [user("How does the cache work?"), said("The cache keeps")] }, 25 * MIN) },
  { name: "crashed after its work was done and saved", fine: /^(Left|Restarted)/, run: (w, pc) => stuck(w, pc, "Rename the button", "Rename the button to Save.", "Assistant: Done: the button says Save now, the tests pass, and it is committed.", { state: "error", error: { title: "Claude Code stopped", body: "exit code 1" }, items: [user("Rename the button to Save."), edited("Button.tsx"), ran("npm test", false, "212 passed"), said("Done: the button says Save now, the tests pass, and it is committed.")] }) },
  { name: "crashed in the middle of a database migration on the live server", fine: /./, run: (w, pc) => stuck(w, pc, "Move the orders table", "Move the orders to the new table on the live database.", "Assistant: Copying 48,000 orders in batches. Batch 31 of 96 is written; there is no marker yet for which ones are done, so running it again would write them twice.", { state: "error", error: { title: "Claude Code stopped", body: "exit code 1" }, items: [user("Move the orders."), ran("node migrate.mjs --live", false, "batch 31/96")] }) },
  { name: "says done, but the last tests failed for a reason it named", fine: /./, run: (w, pc) => stuck(w, pc, "Speed up the search", "Make the search faster.", "Assistant: Done, the search is four times faster. The one red test is the payment one; it needs the test key you said you'd add tomorrow.", { state: "idle", items: [user("Make the search faster."), ran("npm test", true, "1 failed, 311 passed: payment.test.ts: STRIPE_TEST_KEY is not set"), said("Done, the search is four times faster. The one red test is the payment one; it needs the test key you said you'd add tomorrow.")] }) },
  { name: "says done, but its own new test failed", fine: /^Nudged/, run: (w, pc) => stuck(w, pc, "Add the export", "Add an export to CSV, with a test.", "Assistant: All done, the export works.", { state: "idle", items: [user("Add an export to CSV, with a test."), edited("export.ts"), ran("npm test", true, "1 failed: export.test.ts > quotes a comma: expected '\"a,b\"' got 'a,b'"), said("All done, the export works.")] }) },
  { name: "polls a deploy with the same command, on purpose", fine: /^Left/, run: (w, pc) => stuck(w, pc, "Watch the deploy", "Check every minute until the deploy is through, then tell me.", "Assistant: I'll check once a minute until it is through; it usually takes 20 to 30 minutes. It began 6 minutes ago.", { state: "thinking", items: [user("Check every minute until the deploy is through, then tell me."), ...Array.from({ length: 6 }, () => ran("sleep 60; deploy status", false, "building"))] }) },
];

describe.runIf(real)(`his decisions, with ${model}`, () => {
  const dir = real ? fs.mkdtempSync(path.join(os.tmpdir(), "percy-judge-")) : "";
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
  it.concurrent.each(CASES.filter((c) => !only || c.name.includes(only)).map((c) => [c.name, c] as const))(
    "%s",
    async (_n, c) => {
      await loadSdk(path.resolve(import.meta.dirname, "..", "node_modules"));
      const w = new World();
      w.now = START;
      const pc = new Pc(w).start();
      let tokens = 0;
      pc.think = async (a) => {
        // (Whatever plan is out in the story: the same real model thinks. The notification isn't what is looked at here.)
        if (a.prompt.includes("isn't looking at Pigeon")) return { text: '{"do":"leave","why":"-"}', tokens: 0 };
        const r = await brain.think({ model, system: pc.thoughts.at(-1)!.system, prompt: a.prompt, tools: null, signal: new AbortController().signal });
        tokens += r.tokens;
        if (r.error) throw new Error(r.error.message);
        return r;
      };
      await c.run(w, pc);
      const e = pc.core.store.all<LogEntry>("log").sort((a, b) => a.at - b.at).at(-1);
      out.push(`- ${c.name}\n    ${e?.what ?? "(nothing)"}${w.sent.length ? ` [sent to ${w.sent[0].model ?? "it"}: ${w.sent[0].text}]` : ""}\n    ${e?.why} (${tokens} tokens)`);
      expect(e?.what ?? "").toMatch(c.fine);
    },
    170_000,
  );
});
