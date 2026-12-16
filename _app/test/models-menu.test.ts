// The model menu's order: by ability tier, newest version per family, the same rules for both companies.
import { describe, expect, it } from "vitest";
import { allMenu, compareVersion, cycleList, isChosen, nextInCycle, parseModel, shortMenu } from "../src/renderer/lib/models";
import { resetDay } from "../src/renderer/lib/format";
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

  it("moves on from an older version via its family's newest, and from an unknown model from either end", () => {
    const list = cycleList(CLAUDE);
    const v = (x: ReturnType<typeof nextInCycle>) => x?.value;
    expect(v(nextInCycle(list, "opus", "Opus 5.5", 1))).toBe("sonnet");
    expect(v(nextInCycle(list, "opus", "Opus 5.5", -1))).toBe("claude-fable-5-2");
    expect(v(nextInCycle(list, "fable", "Fable 5.1", 1))).toBe("claude-fable-5-2");
    expect(v(nextInCycle(list, "fable", "Fable 5.1", -1))).toBe("sonnet");
    expect(v(nextInCycle(list, "claude-opus-5-5", "Opus 5.5", 1))).toBe("sonnet");
    expect(v(nextInCycle(list, "x", "Mystery", 1))).toBe("claude-fable-5-2");
    expect(nextInCycle([m("default", "Default (recommended)")], "default", "Default", 1)).toBeNull();
  });

  it("keeps every model reachable: variants and labels of any other shape go under their own rows", () => {
    const odd = [...CLAUDE, m("sonnet[1m]", "Sonnet 5.5 (1M context)"), m("arn:aws:bedrock:x", "arn:aws:bedrock:x"), m("opusplan", "Opus Plan Mode")];
    const all = allMenu(odd);
    expect(all.flatMap((g) => g.models.map((x) => x.label))).toEqual(expect.arrayContaining(["Sonnet 5.5 (1M context)", "arn:aws:bedrock:x", "Opus Plan Mode"]));
    expect(all.find((g) => g.tier === "Balanced")!.models.map((x) => x.label).slice(0, 2)).toEqual(["Sonnet 5.5", "Sonnet 5.5 (1M context)"]);
    expect(labels(shortMenu(odd))).toEqual(labels(shortMenu(CLAUDE)));
    // Only Default and custom ids (an API key): Up and Down still go round all of them.
    const custom = [m("default", "Default (recommended)"), m("my-model-a", "my-model-a"), m("my-model-b", "my-model-b")];
    expect(cycleList(custom).map((x) => x.value)).toEqual(["default", "my-model-a", "my-model-b"]);
  });

  it("ticks the chosen model whichever id names it", () => {
    const rows = [...CLAUDE, m("claude-opus-5-5", "Opus 5.5")];
    expect(isChosen(m("opus", "Opus 5.5"), "claude-opus-5-5", rows)).toBe(true);
    expect(isChosen(m("claude-fable-5-2", "Fable 5.2"), "fable", rows)).toBe(false);
    expect(isChosen(m("opus", "Opus 5.5"), null, rows)).toBe(false);
  });

  it("says the reset day in words", () => {
    const now = new Date(2026, 11, 16, 9, 0).getTime();
    expect(resetDay(new Date(2026, 11, 16, 18, 0).toISOString(), now)).toBe("resets today at 18:00");
    expect(resetDay(new Date(2026, 11, 17, 9, 30).toISOString(), now)).toBe("resets tomorrow at 09:30");
    expect(resetDay(new Date(2026, 11, 19, 18, 59).toISOString(), now)).toMatch(/^resets \w+,? \d+ \w+|^resets \w+ \d+ \w+/);
    expect(resetDay(new Date(2026, 11, 16, 8, 0).toISOString(), now)).toBe("resets any moment");
    expect(resetDay(null, now)).toBe("");
  });

  it("takes the company from the list a model came in, not from its name", () => {
    expect(parseModel({ value: "o3", label: "o3", hint: "", current: true, company: "OpenAI" })?.company).toBe("OpenAI");
    expect(parseModel({ value: "codex-mini", label: "Codex Mini", hint: "", current: true, company: "OpenAI" })?.company).toBe("OpenAI");
    expect(parseModel({ value: "opus", label: "Opus 5.5", hint: "", current: true, company: "Anthropic" })?.company).toBe("Anthropic");
  });
});

describe("the matching model at the other company", async () => {
  const { matchingModel } = await import("../src/shared/models");
  const all = [...CLAUDE.map((x) => ({ ...x, company: "Anthropic" as const })), ...OPENAI.map((x) => ({ ...x, company: "OpenAI" as const }))];
  it("goes to the same tier's newest, both ways", () => {
    expect(matchingModel("opus", all)?.value).toBe("gpt-6-sol");
    expect(matchingModel("claude-fable-5-2", all)?.value).toBe("gpt-6-astra");
    expect(matchingModel("gpt-6-sol", all)?.value).toBe("opus");
    expect(matchingModel("gpt-6-luna", all)?.value).toBe("haiku");
  });
  it("reads a full id it hasn't listed, and Default as Opus", () => {
    expect(matchingModel("claude-opus-5-5", all)?.value).toBe("gpt-6-sol");
    expect(matchingModel("claude-haiku-5-5", all)?.value).toBe("gpt-6-luna");
    expect(matchingModel("default", all)?.value).toBe("gpt-6-sol");
  });
  it("falls back to the nearest tier, stronger first, and is null with nobody to go to", () => {
    const onlyLuna = [...CLAUDE, m("gpt-6-luna", "GPT-6 Luna")].map((x) => ({ ...x, company: (x.value.startsWith("gpt") ? "OpenAI" : "Anthropic") as "OpenAI" | "Anthropic" }));
    expect(matchingModel("opus", onlyLuna)?.value).toBe("gpt-6-luna");
    expect(matchingModel("opus", CLAUDE)).toBeNull();
  });
});
