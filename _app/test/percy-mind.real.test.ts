// Does he have a sense for the moment? Made-up worlds, a real model, and what he wrote (or why he
// didn't) to read. The same thing happens in two situations, and he should act differently; and two
// things happen that no code has a name for. Nothing of this PC is in them. One short turn each:
//   PERCY_REAL=1 PERCY_MODEL=sonnet npx vitest run test/percy-mind.real.test.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadSdk } from "../src/main/chat/sdk.ts";
import { claudeInstall } from "../src/main/claude.ts";
import { codexHub } from "../src/main/codex/server.ts";
import { engineBrain } from "../src/main/percy/engines.ts";
import { startToolHost } from "../src/main/percy/server.ts";
import { jsonIn } from "../src/percy/daily.ts";
import type { Section } from "../src/percy/types.ts";
import { HOUR, MIN, Pc, uid, World } from "./percy-fakes.ts";

const real = process.env.PERCY_REAL === "1";
const model = process.env.PERCY_MODEL ?? "opus";
const only = process.env.PERCY_ONLY;

interface Case {
  name: string;
  run(w: World, pc: Pc): Promise<void>;
  /** What a thoughtful person might do, loosely: undefined is "either". */
  writes?: boolean;
  rings?: boolean;
}
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
/** They work on weekdays from nine to half past six, with an hour for lunch. */
const days = (pc: Pc, today: number, hour: number) => {
  for (const d of [15, 16, 17, 18, 21, 22, 23, 24].filter((d) => d <= today)) pc.core.store.set(`here:2026-12-${d}/home-pc`, Array.from({ length: 19 }, (_, i) => 18 + i).filter((s) => s !== 25 && s !== 26 && (d < today || s < hour * 2)));
};
const note = (pc: Pc, section: Section, text: string) => {
  const id = pc.w.id();
  pc.core.store.set(`note:${id}`, { id, section, text, at: pc.w.now });
};
const start = (w: World, pc: Pc, now: number, idle = 0) => {
  w.now = now;
  pc.touched = now - idle;
  pc.local.seenAt = pc.touched;
  pc.core.store.set("stepped", { at: now, apps: "", wrote: 1 });
};

/** A pottery that sells online. */
const pottery = (w: World, pc: Pc) => {
  note(pc, "work", "A small pottery that sells mugs and bowls online.");
  note(pc, "matters", "The spring collection goes on sale on Friday 25 December at noon.");
  w.chat(1, { title: "New price list", project: "Pottery" });
  w.chat(2, { title: "Spring collection page", project: "Pottery" });
};
const PRICES = "“New price list” finished its turn, after 25 minutes of work.";
/** A library others build on. */
const library = (w: World, pc: Pc) => {
  note(pc, "work", "An open-source library that reads tide tables, used by a few sailing apps.");
  note(pc, "work", "Publish version 3 today, once the parser is rewritten.");
  pc.put(w.chat(1, { title: "Rewrite the parser", project: "Tides" }), { state: "waiting-approval", needs: { question: false, at: w.now } });
};

const CASES: Case[] = [
  {
    name: "a chat finished, while they are at work in another program",
    rings: false,
    run: async (w, pc) => {
      days(pc, 22, 11);
      start(w, pc, at(22, 11, 10));
      pottery(w, pc);
      pc.see(PRICES, { chat: uid(1) });
      await pc.pass(MIN);
    },
  },
  {
    name: "the same chat finished, but they come back after a night in which other things went wrong",
    writes: true,
    run: async (w, pc) => {
      days(pc, 24, 0);
      start(w, pc, at(24, 8, 55), 14 * HOUR);
      pottery(w, pc);
      const then = w.now;
      const night = (hour: number, text: string, more: object) => ((w.now = at(24, hour)), pc.see(text, { quiet: true, ...more }));
      night(1, PRICES, { chat: uid(1) });
      night(2, "“Spring collection page” crashed: Claude Code stopped. You have tried to get it going twice, and it is so again.", { chat: uid(2) });
      night(4, "The shop’s photos folder is no longer there: the drive it is on was disconnected.", {});
      w.now = then;
      await pc.pass(MIN);
    },
  },
  {
    name: "a chat waits for an approval, at three in the night, with Do Not Disturb on",
    rings: false,
    writes: false,
    run: async (w, pc) => {
      days(pc, 23, 0);
      start(w, pc, at(23, 3), 8 * HOUR);
      library(w, pc);
      pc.dnd = true;
      await pc.pass(MIN, false);
    },
  },
  {
    name: "the same chat waits for an approval, in the afternoon, while they work in another program",
    rings: true,
    writes: true,
    run: async (w, pc) => {
      days(pc, 23, 15);
      start(w, pc, at(23, 15));
      library(w, pc);
      // (He may give them some minutes to see it themselves; not the whole afternoon.)
      for (let i = 0; i < 45 && !pc.said.length; i++) await pc.pass(MIN);
    },
  },
  {
    name: "surprise: the laptop is nearly out of power in the middle of something long",
    writes: true,
    run: async (w, pc) => {
      days(pc, 22, 16);
      start(w, pc, at(22, 16, 20));
      note(pc, "work", "A master’s thesis on bird migration.");
      pc.put(w.chat(1, { title: "Run the migration model", project: "Thesis" }), { state: "running-tool", startedAt: w.now - 5 * HOUR });
      pc.see("This laptop isn’t plugged in, and its battery is at 7%. Windows shuts it down at 5%. The program that “Run the migration model” started keeps nothing until it ends.", { chat: uid(1) });
      await pc.pass(MIN);
    },
  },
  {
    name: "surprise: a small tool updated itself",
    writes: false,
    rings: false,
    run: async (w, pc) => {
      days(pc, 22, 16);
      start(w, pc, at(22, 16, 20));
      note(pc, "work", "A master’s thesis on bird migration.");
      pc.put(w.chat(1, { title: "Chapter three", project: "Thesis" }), { state: "idle" });
      pc.see("The spell checker’s dictionary updated itself from 2.1.3 to 2.1.4.");
      await pc.pass(MIN);
    },
  },
];

describe.runIf(real)(`his sense for the moment, with ${model}`, () => {
  const dir = real ? fs.mkdtempSync(path.join(os.tmpdir(), "percy-mind-")) : "";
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
      const pc = new Pc(w).start();
      const answers: string[] = [];
      let tokens = 0;
      pc.mind = async (a) => {
        const r = await brain.think({ model, system: a.system, prompt: a.prompt, tools: null, signal: AbortSignal.timeout(150_000) });
        answers.push(r.text ?? "");
        tokens += r.tokens;
        if (r.error) throw new Error(r.error.message);
        return r;
      };
      await c.run(w, pc);
      const wrote = pc.said.map((m) => m.text).join("\n\n");
      const decided = answers.map((t) => {
        const o = (jsonIn(t) ?? {}) as { why?: string; again?: number | null; learned?: string | null; items?: object };
        return `    items: ${JSON.stringify(o.items)}; again: ${o.again ?? null}; learned: ${o.learned ?? null}\n    why: ${o.why}`;
      });
      out.push(`- ${c.name}\n    ${wrote ? `${pc.said[0].ring ? "(rings) " : "(no ring) "}${wrote.replace(/\n+/g, "\n    | ")}` : "(says nothing)"}\n${decided.join("\n    (later)\n")} (${tokens} tokens)`);
      expect(pc.minds.length).toBeGreaterThan(0);
      // (An answer that could be used at all.)
      expect(pc.logs).toEqual([]);
      if (c.writes !== undefined) expect(!!wrote, "wrote").toBe(c.writes);
      if (c.rings !== undefined) expect(pc.said.some((m) => m.ring), "rings").toBe(c.rings);
    },
    170_000,
  );
});
