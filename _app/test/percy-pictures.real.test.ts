// Can each of the three programs Percy thinks with be shown a picture a tool of his gives back? Each
// gets one tool that returns a square of one colour, twice, and must name the colour. What comes out
// decides `PICTURES` in engines.ts. Costs six short turns on this PC's own plans, so only when asked for:
//   PERCY_REAL=1 npx vitest run test/percy-pictures.real.test.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadSdk } from "../src/main/chat/sdk.ts";
import { claudeInstall } from "../src/main/claude.ts";
import { engineBrain, PICTURES } from "../src/main/percy/engines.ts";
import { startToolHost } from "../src/main/percy/server.ts";
import { codexHub } from "../src/main/codex/server.ts";
import { companyOfId } from "../src/shared/models.ts";
import { square } from "./percy-fakes.ts";

const real = process.env.PERCY_REAL === "1";
const COLOURS: Record<string, [number, number, number]> = { red: [220, 20, 20], green: [20, 170, 40], blue: [20, 60, 220], yellow: [240, 220, 20] };
describe.runIf(real)("a picture from a tool, for real", () => {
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
  for (const model of ["haiku", "gpt-6-luna", process.env.PERCY_GEMINI ?? "gemini-helium"])
    it(
      model,
      async () => {
        if (model === "haiku") expect((await loadSdk(path.resolve(import.meta.dirname, "..", "node_modules"))).ok).toBe(true);
        const names = Object.keys(COLOURS).sort(() => Math.random() - 0.5).slice(0, 2);
        const seen: string[] = [];
        for (const name of names) {
          const tools = {
            list: [{ name: "show_picture", description: "Shows you a picture.", inputSchema: { type: "object", properties: {}, additionalProperties: false }, readOnly: true }],
            call: async () => ({ text: "This is the picture.", images: [{ data: square(...COLOURS[name]), mimeType: "image/png" }] }),
          };
          const a = await brain.think({ model, system: "You are a helper. Answer in one short line.", prompt: `Use your tool to get the picture. It is one colour all over. Answer with that colour: ${Object.keys(COLOURS).join(", ")}. If you were shown no picture, answer: none.`, tools, signal: new AbortController().signal });
          console.log(model, name, JSON.stringify(a));
          seen.push((a.text ?? "").toLowerCase());
        }
        const sees = names.every((n, i) => seen[i].includes(n));
        console.log(model, "sees pictures:", sees, "is set to:", PICTURES[companyOfId(model)]);
        // (What it is set to must be what it does. One that is set to get none is told so by the tool, and must say "none".)
        expect(sees).toBe(PICTURES[companyOfId(model)]);
      },
      200_000,
    );
});
