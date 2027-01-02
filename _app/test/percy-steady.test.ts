// What Percy does when something doesn't go as it should: an app that never answers, the app closing on
// the PC that is on watch, a call nobody hangs up. Apps, PCs and the far side of the call are made up.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { codexHub } from "../src/main/codex/server.ts";
import { engineBrain } from "../src/main/percy/engines.ts";
import { Calls } from "../src/main/percy/calls.ts";
import { toTools } from "../src/percy/apps.ts";
import { Watch } from "../src/percy/lease.ts";
import { deedsText, UNSURE } from "../src/percy/word.ts";
import type { Action, LogEntry } from "../src/percy/types.ts";
import { MIN, Pc, plays, World, youAsked } from "./percy-fakes.ts";
// @ts-expect-error (plain JavaScript, shared with the end-to-end tests)
import { standin } from "./openai-standin.mjs";

const ends: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of ends.splice(0)) await f();
});

type Got = { text: string; isError?: boolean }[];
const desk = () => {
  const pc = new Pc(new World()).start();
  pc.core.setBounds({ level: "small" });
  pc.apps = [{ view: { name: "Shelves", from: "server", state: "on" }, tools: toTools([{ name: "tick_pot" }]) }];
  pc.appSays = "Ok.";
  pc.check = youAsked();
  return pc;
};
const asks = async (pc: Pc, input: Record<string, unknown>) => {
  const got: Got = [];
  pc.think = plays([["change_app", { app: "Shelves", tool: "tick_pot", ...input }]], "There.", got);
  pc.w.now += 1000;
  await pc.core.write("Tick the pots for me");
  return got[0];
};
const pots = (n: number) => Array.from({ length: n }, (_, i) => ({ pot: `p${i + 1}` }));

describe("an app that gives no answer", () => {
  it("isn't taken for a no: he is told to look, and his record says nobody knows", async () => {
    const pc = desk();
    pc.appSilent = () => true;
    const r = await asks(pc, { input: { pot: "p1" } });
    expect(r).toMatchObject({ isError: true, text: expect.stringContaining(`No answer came, so ${UNSURE}: it may have been. Look before`) });
    expect(r.text).not.toContain("didn't work");
    expect(pc.appCalls).toHaveLength(1);
    const e = pc.log.at(-1)!;
    expect(e).toMatchObject({ outcome: "failed", unsure: true });
    expect(deedsText([e], 0, 4500, String)).toContain(`: ${UNSURE}.`);
    expect(pc.core.store.all<Action>("act").at(-1)).toMatchObject({ state: "failed", unsure: true });
  });
  it("a no is still a no", async () => {
    const pc = desk();
    pc.appFails = true;
    expect((await asks(pc, { input: { pot: "p1" } })).text).toContain("It didn't work");
    expect(pc.log.at(-1)!.unsure).toBeUndefined();
  });
  it("among many: which ones, apart from what was done", async () => {
    const pc = desk();
    pc.appSilent = (a) => a.pot === "p2" || a.pot === "p4";
    const r = await asks(pc, { inputs: pots(5) });
    expect(r.text).toContain("3 of 5 done.");
    expect(r.text).toContain(`No answer came for number 2, 4: ${UNSURE}. Look before you do those again.`);
    expect(r.text).not.toContain("didn't work");
    expect(pc.log.at(-1)!.why).toContain("3 of 5 done. No answer came for 2.");
  });
  it("the same for what was under way when the app closed", () => {
    const pc = new Pc(new World());
    pc.saved.entries["log:x"] = { at: 1, v: { id: "x", at: pc.w.now, pc: pc.name, what: "Tick a pot", why: "", by: "you", outcome: "started" } satisfies LogEntry } as never;
    pc.start();
    expect(pc.log.find((e) => e.id === "x")).toMatchObject({ outcome: "failed", unsure: true });
  });
});

describe("stopped while it still starts", () => {
  it("Codex doesn't begin, and he isn't kept waiting for it", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "percy-steady-"));
    const log = path.join(dir, "log.jsonl");
    codexHub.stop();
    codexHub.command = { exe: process.execPath, args: [path.join(import.meta.dirname, "helpers", "fake-codex.mjs")] };
    codexHub.env = { ...process.env, CODEX_HOME: dir, FAKE_CODEX_LOG: log, FAKE_CODEX_START_MS: "1500" };
    ends.push(() => codexHub.stop());
    const brain = engineBrain({ claudePath: () => null, dir: () => dir, host: async () => { throw new Error("no tools here"); } });
    const stop = new AbortController();
    const t = brain.think({ model: "gpt-6-luna", system: "", prompt: "where", signal: stop.signal } as never);
    const asked = (m: string) => fs.existsSync(log) && fs.readFileSync(log, "utf8").includes(`"${m}"`);
    await vi.waitFor(() => expect(asked("thread/start")).toBe(true), { timeout: 10_000 });
    stop.abort();
    expect(await t).toMatchObject({ text: null, error: { message: "Stopped." } });
    expect(asked("turn/start")).toBe(false);
  }, 20_000);
});

describe("the watch, when the app closes", () => {
  const two = async () => {
    const w = new World();
    const [a, b] = ["a", "b"].map((pc) => new Watch({ pc, name: pc }, w.io(), () => w.now));
    await a.tick(false, true);
    await b.tick(false, false);
    expect([a.here, b.here]).toEqual([true, false]);
    return { w, a, b };
  };
  it("another PC has it within five minutes, not twenty", async () => {
    const { w, a, b } = await two();
    a.close();
    expect(a.here).toBe(false);
    let n = 0;
    for (; n < 30 && !b.here; n++) (w.now += MIN), await b.tick(false, false);
    expect(n).toBeLessThanOrEqual(5);
    expect(b.other("a")).toBe(false);
    // (Once: closing again, or a PC that isn't on watch, writes nothing.)
    const rev = w.lease!.rev;
    a.close();
    expect(w.lease!.rev).toBe(rev);
  });
  it("what another PC wrote meanwhile stays, and a watch it has since isn't ended", async () => {
    const { w, a, b } = await two();
    await b.claim("chat:x");
    a.close();
    expect(w.lease!.value.until).toBeLessThan(w.now);
    expect(w.lease!.value.claims["chat:x"]?.pc).toBe("b");
    const second = await two();
    second.w.lease!.value = { ...second.w.lease!.value, pc: "b", until: second.w.now + 15 * MIN };
    second.a.close();
    expect(second.w.lease!.value.until).toBeGreaterThan(second.w.now);
  });
  it("opened again, it has the watch again", async () => {
    const { w, a } = await two();
    a.close();
    w.now += MIN;
    const again = new Watch({ pc: "a", name: "a" }, w.io(), () => w.now);
    await again.tick(false, true);
    expect(again.here).toBe(true);
  });
  it("his core hands it on as it stops", async () => {
    const w = new World();
    const pc = new Pc(w).start();
    await pc.pass(MIN);
    expect(w.lease!.value.until).toBeGreaterThan(w.now);
    pc.core.stop();
    expect(w.lease!.value.until).toBeLessThan(w.now);
  });
});

describe("a call nobody hangs up", () => {
  const KEY = `sk-test-${"a1".repeat(12)}`;
  const line = async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    ends.push(() => vi.useRealTimers());
    const far = await standin({ key: KEY, on: () => {} });
    const logs: string[] = [];
    let now = Date.now();
    const calls = new Calls({ now: () => now, key: () => KEY, voice: () => "willow", base: far.base, think: async (x) => `You said ${x}`, keep: () => {}, spent: () => {}, unsaid: () => {}, changed: () => {}, log: (t) => void logs.push(t) });
    ends.push(() => far.close(), () => calls.stop());
    await calls.start("v=0\r\noffer");
    await vi.waitFor(() => expect(far.lines).toBeGreaterThan(0));
    /** So many minutes go by; somebody talks in each, and every `ask`th is for him to think about. */
    const pass = async (minutes: number, ask = 0) => {
      for (let i = 1; i <= minutes && calls.now; i++) {
        now += MIN;
        far.send({ type: "session.input_transcript.delta", delta: `word ${i} `, start_ms: i, end_ms: i + 1 });
        if (ask && i % ask === 0) far.send({ type: "session.delegation.created", delegation: { id: `d${now}` } });
        await new Promise((r) => setTimeout(r, ask && i % ask === 0 ? 340 : 8));
        vi.advanceTimersByTime(10_000);
      }
    };
    return { calls, logs, pass };
  };
  it("with only the radio on it ends after an hour", async () => {
    const l = await line();
    await l.pass(59);
    expect(l.calls.now).not.toBeNull();
    await l.pass(3);
    expect(l.calls.now).toBeNull();
    expect(l.logs.join()).toContain("nothing was asked of him for ten minutes");
  });
  it("one that is a real talk goes on, two hours at most", async () => {
    const l = await line();
    await l.pass(118, 9);
    expect(l.calls.now).not.toBeNull();
    await l.pass(4, 9);
    expect(l.calls.now).toBeNull();
    expect(l.logs.join()).toContain("two hours");
  }, 20_000);
});
