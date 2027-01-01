// Your real connected apps, as Percy gets their own tools: nothing is called there and no model runs. Only
// counts are printed:
//   PERCY_REAL_APPS=1 npx vitest run test/percy-known.real.test.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { loadSdk } from "../src/main/chat/sdk.ts";
import { claudeInstall } from "../src/main/claude.ts";
import { appsPort } from "../src/main/percy/apps.ts";
import { claudeApps } from "../src/main/percy/claude-apps.ts";
import { toolsFor } from "../src/main/percy/tools.ts";
import { newTurn } from "../src/percy/policy.ts";
import { Pc, World } from "./percy-fakes.ts";

it.runIf(process.env.PERCY_REAL_APPS === "1")("the account's apps are there by name, with what they take, and the next start needs no wait", async () => {
  await loadSdk(path.join(import.meta.dirname, "..", "node_modules"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "percy-known-"));
  const side = () => claudeApps({ claudePath: () => claudeInstall().path, signedIn: async () => true, cwd: () => os.homedir(), servers: () => ({}), file: () => path.join(dir, "account.json") });
  const first = side();
  const port = appsPort({ servers: () => ({}), claude: first }, () => []);
  try {
    const t = Date.now();
    const full = () => port.known!().flatMap((a) => a.tools).filter((x) => Object.keys((x.inputSchema as { properties?: object }).properties ?? {}).length).length;
    while (!full() && Date.now() - t < 80_000) await new Promise((r) => setTimeout(r, 500));
    const known = port.known!();
    console.log(`${known.length} apps, ${known.flatMap((a) => a.tools).length} tools, ${full()} with fields, after ${Math.round((Date.now() - t) / 1000)} s`);
    expect(full()).toBeGreaterThan(0);
    const again = appsPort({ servers: () => ({}), claude: side() }, () => []);
    const began = Date.now();
    const pc = new Pc(new World()).start();
    Object.assign(pc.core.ports.apps, { known: again.known, call: () => Promise.reject(new Error("nothing is called")) });
    const list = await toolsFor(pc.core, newTurn("Hello"), "talk").apps!();
    console.log(`the next start: ${list.length} tools by name in ${Date.now() - began} ms; ${JSON.stringify(list.map((x) => x.name)).length} letters of names; ${list.filter((x) => x.name.length > 50).length} too long`);
    expect(new Set(list.map((x) => x.name)).size).toBe(list.length);
    again.stop!();
  } finally {
    port.stop!();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}, 100_000);
