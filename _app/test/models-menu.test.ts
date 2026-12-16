// The model menu's order: by ability tier, newest version per family, the same rules for both companies.
import { describe, expect, it } from "vitest";
import { allMenu, compareVersion, cycleIndex, cycleList, parseModel, shortMenu } from "../src/renderer/lib/models";
import type { ModelChoice } from "../src/shared/types";

const m = (value: string, label: string, current = !value.startsWith("claude-")): ModelChoice => ({ value, label, hint: "", current });

// What Claude Code reported on the Home PC on 15 Dec 2026: "fable" is 5.1, while 5.2 only has a full id.
const CLAUDE = [
  m("default", "Default (recommended)"),
  m("opus", "Opus 5.5"),
  m("claude-fable-5-2", "Fable 5.2"),
  m("sonnet", "Sonnet 5.5"),
  m("haiku", "Haiku 5.5"),
  m("fable", "Fable 5.1"),
  m("claude-haiku-4-5-20251001", "Haiku 4.5"),
  m("claude-sonnet-5", "Sonnet 5"),
  m("claude-opus-5", "Opus 5"),
  m("claude-fable-5", "Fable 5"),
  m("claude-opus-4-8", "Opus 4.8"),
];
const OPENAI = [m("gpt-6-luna", "GPT-6 Luna"), m("gpt-5.6-luna", "GPT-5.6 Luna"), m("gpt-6-sol", "GPT-6 Sol"), m("gpt-6-astra", "GPT-6 Astra"), m("gpt-6-terra", "GPT-6 Terra")];

const labels = (groups: ReturnType<typeof shortMenu>) => groups.map((g) => [g.tier, g.models.map((x) => x.label)]);

describe("model menu order", () => {
  it("reads family, version and company from the label", () => {
    expect(parseModel(m("claude-fable-5-2", "Fable 5.2"))).toMatchObject({ family: "fable", version: [5, 2], company: "Anthropic", tier: "Most capable" });
    expect(parseModel(m("gpt-5.6-luna", "GPT-5.6 Luna"))).toMatchObject({ family: "luna", version: [5, 6], company: "OpenAI", tier: "Fastest" });
    expect(parseModel(m("default", "Default (recommended)"))).toBeNull();
    expect(compareVersion([5, 2], [5, 1])).toBeLessThan(0);
    expect(compareVersion([5], [5, 1])).toBeGreaterThan(0);
  });

  it("puts Fable 5.2 on top, not the 5.1 that Claude Code calls fable", () => {
    expect(labels(shortMenu(CLAUDE))).toEqual([
      ["Most capable", ["Fable 5.2"]],
      ["Strong", ["Opus 5.5"]],
      ["Balanced", ["Sonnet 5.5"]],
    ]);
  });

  it("mixes both companies by ability, three families each, by name within a tier", () => {
    expect(labels(shortMenu([...CLAUDE, ...OPENAI]))).toEqual([
      ["Most capable", ["Fable 5.2", "GPT-6 Astra"]],
      ["Strong", ["GPT-6 Sol", "Opus 5.5"]],
      ["Balanced", ["GPT-6 Terra", "Sonnet 5.5"]],
    ]);
    expect(cycleList([...CLAUDE, ...OPENAI]).map((x) => x.value)).toEqual(["claude-fable-5-2", "gpt-6-astra", "gpt-6-sol", "opus", "gpt-6-terra", "sonnet"]);
  });

  it("lists everything under All models, newest first in each family, aliases kept over same-version ids", () => {
    const all = allMenu([...CLAUDE, m("claude-opus-5-5", "Opus 5.5"), ...OPENAI]);
    expect(labels(all)).toEqual([
      ["Most capable", ["Fable 5.2", "Fable 5.1", "Fable 5", "GPT-6 Astra"]],
      ["Strong", ["GPT-6 Sol", "Opus 5.5", "Opus 5", "Opus 4.8"]],
      ["Balanced", ["GPT-6 Terra", "Sonnet 5.5", "Sonnet 5"]],
      ["Fastest", ["GPT-6 Luna", "GPT-5.6 Luna", "Haiku 5.5", "Haiku 4.5"]],
    ]);
    expect(all[1].models.find((x) => x.label === "Opus 5.5")?.value).toBe("opus");
  });

  it("works with the bare names shown before Claude Code answers, and puts unknown families last", () => {
    expect(labels(shortMenu([m("opus", "Opus"), m("sonnet", "Sonnet"), m("haiku", "Haiku")]))).toEqual([
      ["Strong", ["Opus"]],
      ["Balanced", ["Sonnet"]],
      ["Fastest", ["Haiku"]],
    ]);
    expect(allMenu([m("claude-nova-1", "Nova 1")]).map((g) => g.tier)).toEqual(["Other"]);
  });

  it("finds an older version's place in the cycle by its family", () => {
    const list = cycleList(CLAUDE);
    expect(cycleIndex(list, "opus", "Opus 5.5")).toBe(1);
    expect(cycleIndex(list, "fable", "Fable 5.1")).toBe(0);
    expect(cycleIndex(list, "claude-haiku-4-5-20251001", "Haiku 4.5")).toBe(-1);
  });
});
