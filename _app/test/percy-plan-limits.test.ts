// Only made-up replies and a fake clock. No provider or account is contacted.
import { describe, expect, it, vi } from "vitest";
import { toMeters } from "../src/main/antigravity/locate";
import { toPlanUsage } from "../src/main/chat/usage";
import { toCodexUsage } from "../src/main/codex/account";
import { planFacts } from "../src/percy/picture";
import { FRESH_MS, leftOf, planView } from "../src/percy/plans";
import type { Company } from "../src/percy/types";
import type { PlanUsage } from "../src/shared/types";
import { HOUR, MIN, Pc, usage, World } from "./percy-fakes";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));

const now = Date.parse("2026-08-10T10:00:00Z");
const reset = "2026-08-10T12:00:00Z";
const week = "2026-08-16T08:00:00Z";
const read = "2026-08-10T09:59:00Z";
const claude = () => toPlanUsage({
  subscription_type: "max",
  rate_limits_available: true,
  rate_limits: {
    five_hour: { utilization: 59, resets_at: reset },
    seven_day: { utilization: 71, resets_at: week },
    model_scoped: [{ display_name: "Fable", utilization: 93, resets_at: week }],
  },
}, Date.parse(read))!;
const describePlan = (company: Company, u: PlanUsage | null) =>
  planFacts([{ usage: u, view: planView(company, u, null, true, undefined, now) }], now);

describe("what Percy sees of plan limits", () => {
  it("gives the same independent readings in conversation, in the background and at a limit", async () => {
    const w = new World();
    w.now = now;
    w.plans.Anthropic.usage = claude();
    w.plans.OpenAI.usage = usage(100, now + HOUR, now);
    const pc = new Pc(w).start();
    await pc.core.write("Which windows have room?");
    const reply = pc.thoughts.at(-1)!.prompt;
    pc.see("A task finished.");
    await pc.pass(MIN);
    const mind = pc.minds.at(-1)!.prompt;
    const id = w.chat(1, { model: "gpt-6-sol" });
    await pc.core.atLimit(id, "gpt-6-sol", "default", "C:/site");
    const decision = pc.thoughts.at(-1)!.prompt;
    expect(decision).toContain("What you can do");
    for (const prompt of [reply, mind, decision]) {
      expect(prompt).toContain(`Session (5-hour): 59% used, 41% left, resets ${reset}, read ${read}`);
      expect(prompt).toContain(`Weekly: 71% used, 29% left, resets ${week}, read ${read}`);
      expect(prompt).toContain(`Weekly · Fable: 93% used, 7% left, resets ${week}, read ${read}`);
      expect(prompt).not.toMatch(/Claude: .*% left/);
    }
  });

  it("doesn't substitute a week for an absent session, or a model's week for the plan's", () => {
    const u = claude();
    u.meters.shift();
    const weekly = describePlan("Anthropic", u);
    expect(weekly).toContain("Session (5-hour): unavailable");
    expect(weekly).toContain("Weekly: 71% used");
    u.meters.shift();
    const model = describePlan("Anthropic", u);
    expect(model).toContain("Weekly: unavailable");
    expect(model).toContain("Weekly · Fable: 93% used");
    expect(describePlan("OpenAI", null).match(/unavailable/g)).toHaveLength(2);
    expect(describePlan("Anthropic", usage(0, null, now))).toContain("0% used, 100% left, reset time unknown");
  });

  it("uses the reading's time, even when the cache was just filled or a refresh fails", async () => {
    const w = new World();
    w.now = now;
    const pc = new Pc(w).start();
    const check = vi.spyOn(pc.core.ports.plans, "read");
    w.plans.Anthropic.usage = claude();
    const prompt = async () => planFacts(await pc.core.readPlans(false), w.now);
    expect(await prompt()).toContain("Session (5-hour): 59% used");
    w.now = Date.parse(read) + FRESH_MS;
    expect(await prompt()).toContain(`Session (5-hour): stale, current usage unknown. Last reading 59% used, 41% left, resets ${reset}, read ${read}`);
    expect(await prompt()).toContain("Weekly: stale");
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("doesn't show signed-out readings or invent a time for an invalid reading", () => {
    const u = usage(32, null, NaN);
    u.meters[0].resetsAt = "invalid";
    const s = describePlan("Anthropic", u);
    expect(s).toContain("stale, current usage unknown");
    expect(s).toContain("reset time unknown, read unknown");
    const view = planView("Anthropic", u, "max", false, undefined, now);
    expect(planFacts([{ usage: u, view }], now)).toBe("- Claude: signed out, so it can't be used.");
  });

  it("takes updated readings from memory even within five minutes and refreshes when that session ends", async () => {
    const w = new World();
    const pc = new Pc(w).start();
    pc.core.ports.plans.cached = (company) => w.plans[company].usage;
    const check = vi.spyOn(pc.core.ports.plans, "read");
    await pc.core.readPlans(false);
    w.now += MIN;
    w.plans.Anthropic.usage = usage(61, w.now + MIN, w.now);
    expect(planFacts(await pc.core.readPlans(false), w.now)).toContain("Session (5-hour): 61% used");
    expect(check).toHaveBeenCalledTimes(1);
    w.now += MIN;
    expect(planFacts(await pc.core.readPlans(false), w.now)).toContain("Session (5-hour): current usage unknown");
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("at the exact reset, waits for an actual session reading and keeps the valid week", async () => {
    const w = new World();
    w.now = now;
    const pc = new Pc(w).start();
    const u = claude();
    u.meters[0].resetsAt = new Date(now + MIN).toISOString();
    w.plans.Anthropic.usage = u;
    pc.core.ports.plans.cached = (company) => w.plans[company].usage;
    const check = vi.spyOn(pc.core.ports.plans, "read");
    await pc.core.readPlans(false);
    w.now += MIN;
    const after = planFacts(await pc.core.readPlans(false), w.now);
    expect(after).toContain("Session (5-hour): current usage unknown. Reset time passed at 2026-08-10T10:01:00Z");
    expect(after).not.toMatch(/59% used|100% left/);
    expect(after).toContain("Weekly: 71% used");
    expect(leftOf({ ...u, meters: [u.meters[0]] }, null, w.now)).toBeNull();
    w.plans.Anthropic.usage = usage(3, w.now + 5 * HOUR, w.now);
    expect(planFacts(await pc.core.readPlans(false), w.now)).toContain("Session (5-hour): 3% used, 97% left");
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("identifies Codex windows by duration, even when reversed, and never calls a monthly or unknown window weekly", () => {
    const u = toCodexUsage({
      primary: { usedPercent: 42, windowDurationMins: 10080, resetsAt: Date.parse(week) / 1000 },
      secondary: { usedPercent: 8, windowDurationMins: 300, resetsAt: Date.parse(reset) / 1000 },
    }, now);
    const s = describePlan("OpenAI", u);
    expect(s).toContain(`Session: 8% used, 92% left, resets ${reset}`);
    expect(s).toContain(`Weekly: 42% used, 58% left, resets ${week}`);
    const other = describePlan("OpenAI", toCodexUsage({ primary: { usedPercent: 4 }, secondary: { usedPercent: 54, windowDurationMins: 43200 } }, now));
    expect(other).toContain("Weekly: unavailable");
    expect(other).toContain("Monthly: 54% used");
    expect(other).toContain("Unknown window: 4% used");
  });

  it("keeps Google's named groups separate and doesn't turn an unidentified bucket into a week", () => {
    const meters = toMeters({ command: { data: { groups: [
      { buckets: [{ window: "FIVE_HOUR", remaining_fraction: 0.7, reset_time: reset }, { window: "WEEKLY", remaining_fraction: 0.42, reset_time: week }] },
      { name: "Extra Models", buckets: [{ window: "7d", remaining_fraction: 0.32 }, { window: "5h", remaining_fraction: 0.2 }, { remaining_fraction: 0.44 }] },
    ] } } });
    const s = describePlan("Google", { at: now, plan: null, meters });
    expect(s).toContain(`Session (5-hour): 30% used, 70% left, resets ${reset}`);
    expect(s).toContain(`Weekly: 58% used, 42% left, resets ${week}`);
    expect(s).toContain("Weekly · Extra: 68% used");
    expect(s).toContain("5-hour session · Extra: 80% used");
    expect(s).toContain("Unknown window · Extra: 56% used");
  });
});
