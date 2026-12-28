// Can each of the three programs Percy thinks with see a picture you send him with a message? Each is
// given a square of one colour with its question, twice, and must name the colour. What comes out
// decides `SEES` in engines.ts. Costs six short turns on this PC's own plans, so only when asked for:
//   PERCY_REAL=1 npx vitest run test/percy-images.real.test.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadSdk } from "../src/main/chat/sdk.ts";
import { claudeInstall } from "../src/main/claude.ts";
import { engineBrain, SEES } from "../src/main/percy/engines.ts";
import { startToolHost } from "../src/main/percy/server.ts";
import { codexHub } from "../src/main/codex/server.ts";
import { companyOfId } from "../src/shared/models.ts";
import { square } from "./percy-fakes.ts";

const real = process.env.PERCY_REAL === "1";
const COLOURS: Record<string, [number, number, number]> = { red: [220, 20, 20], green: [20, 170, 40], blue: [20, 60, 220], yellow: [240, 220, 20] };
describe.runIf(real)("a picture with your message, for real", () => {
  const dir = real ? fs.mkdtempSync(path.join(os.tmpdir(), "percy-real-")) : "";
  const host = real ? startToolHost("0.0.0") : null;
  const brain = engineBrain({ claudePath: () => claudeInstall().path, dir: () => path.join(dir, "empty"), host: () => host! });
  afterAll(async () => {
    (await host)?.stop();
    codexHub.stop?.();
    await new Promise((r) => setTimeout(r, 1500));
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    } catch {}
  });
  for (const model of (process.env.PERCY_MODELS ?? `haiku,gpt-6-luna,${process.env.PERCY_GEMINI ?? "gemini-helium"}`).split(","))
    it(
      model,
      async () => {
        if (companyOfId(model) === "Anthropic") expect((await loadSdk(path.resolve(import.meta.dirname, "..", "node_modules"))).ok).toBe(true);
        const names = Object.keys(COLOURS).sort(() => Math.random() - 0.5).slice(0, 2);
        const seen: string[] = [];
        for (const name of names) {
          // (With a tool of his at hand, as in his chat: the picture must get there all the same.)
          const tools = { list: [{ name: "word_of_the_day", description: "The word of the day.", inputSchema: { type: "object", properties: {}, additionalProperties: false }, readOnly: true }], call: async () => ({ text: "heron" }) };
          const a = await brain.think({ model, system: "You are a helper. Answer in one short line.", prompt: `The user sent a picture with this. It is one colour all over. Answer with that colour: ${Object.keys(COLOURS).join(", ")}. If you were given no picture, answer: none.`, tools, signal: new AbortController().signal, images: [{ name: "square.png", mediaType: "image/png", data: square(...COLOURS[name]) }] });
          console.log(model, name, JSON.stringify(a));
          seen.push((a.text ?? "").toLowerCase());
          expect(a.tokens).toBeGreaterThan(0);
        }
        const sees = names.every((n, i) => seen[i].includes(n));
        console.log(model, "sees your pictures:", sees, "is set to:", SEES[companyOfId(model)]);
        expect(sees).toBe(SEES[companyOfId(model)]);
      },
      200_000,
    );
});
