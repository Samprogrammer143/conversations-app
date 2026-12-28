// Your automations on your other PCs (main/automations/shared.ts): seen there, never run or lost there.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SharedAutomations } from "../src/main/automations/shared";
import type { Automation, AutomationRun } from "../src/shared/types";

const ends: (() => void)[] = [];
afterEach(() => ends.splice(0).forEach((e) => e()));
const temp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "auto-shared-"));
  ends.push(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
const auto = (id: string, machine: string, more: Partial<Automation> = {}): Automation => ({ id, name: `Report ${id}`, prompt: "Write it", schedule: { kind: "daily", time: "08:00" }, model: "opus", projectId: "folder:x", folder: null, ownCopy: false, switchOnLimit: true, permissionMode: "default", tellMe: "needs", paused: false, machine, createdAt: "2026-12-01T00:00:00.000Z", lastAt: null, ...more });
const run = (id: string, automationId: string): AutomationRun => ({ id, automationId, at: "2026-12-02T08:00:00.000Z", endedAt: null, conversationId: null, state: "done", summary: "Done", files: null, durationMs: 1, switchedTo: null, reviewed: false });
let clock = 1000;
function pc(name: string, repo: string, automations: Automation[] = [], runs: AutomationRun[] = [], remote = true) {
  const own = { automations, runs };
  let told = 0;
  const s = new SharedAutomations({ dir: temp(), repo, config: () => (remote ? { remote: "r" } : null), machine: () => name, log: () => {}, engine: async () => ({ ok: true, json: null }), now: () => ++clock }, () => own, () => void told++);
  ends.push(() => s.stop());
  const slug = name.toLowerCase().replace(/ /g, "-");
  const up = () => {
    const f = path.join(repo, "_shared", "percy", "automations", `${slug}.json`);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify((s as any).store.file()));
  };
  return { s, own, up, told: () => told };
}

describe("automations on your other PCs", () => {
  it("are listed there as the other PC's, with their last runs and when they run next", () => {
    const repo = temp();
    pc("Uni PC", repo, [auto("a", "Uni PC")], Array.from({ length: 9 }, (_, i) => run(`r${i}`, "a"))).up();
    const home = pc("Home PC", repo, [auto("b", "Home PC")]);
    const got = home.s.others(new Date("2026-12-28T20:00:00"));
    expect(got.automations).toEqual([expect.objectContaining({ id: "a", machine: "Uni PC", away: true })]);
    expect(got.runs.map((r) => r.id)).toEqual(["r4", "r5", "r6", "r7", "r8"]);
    expect(new Date(got.next.a!).getTime()).toBeGreaterThan(new Date("2026-12-28T20:00:00").getTime());
  });
  it("follow a change and a removal", () => {
    const repo = temp();
    const uni = pc("Uni PC", repo, [auto("a", "Uni PC")]);
    uni.up();
    const home = pc("Home PC", repo);
    uni.own.automations[0] = { ...uni.own.automations[0], paused: true };
    uni.s.tell();
    uni.up();
    home.s.look();
    expect(home.s.others().next.a).toBeNull();
    expect(home.told()).toBe(1);
    uni.own.automations = [];
    uni.s.tell();
    uni.up();
    home.s.look();
    expect(home.s.others().automations).toEqual([]);
  });
  it("aren't read from a file that holds something else", () => {
    const repo = temp();
    const f = path.join(repo, "_shared", "percy", "automations", "odd.json");
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ v: 1, pc: "odd", name: "Odd", entries: { "auto:x": { at: 1, v: { a: { id: "x" }, runs: "no" } }, "auto:y": { at: 1, v: 5 } } }));
    expect(pc("Home PC", repo).s.others().automations).toEqual([]);
  });
  it("stay on their PC where there is no other to tell", () => {
    const repo = temp();
    pc("Uni PC", repo, [auto("a", "Uni PC")]).up();
    expect(pc("Home PC", repo, [], [], false).s.others().automations).toEqual([]);
  });
});
