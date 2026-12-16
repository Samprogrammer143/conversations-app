// The model menu's order (Figma: "Codex (for review)" C2 and the All models menu).
// Models are grouped by ability, not by company: a family's tier is fixed below,
// and a family's newest version is worked out from its version number, never from
// which ids Claude Code happens to give a short alias (it calls "fable" Fable 5.1
// while Fable 5.2 only appears as claude-fable-5-2).

import type { ModelChoice } from "../../shared/types";

export type Company = "Anthropic" | "OpenAI";
export const TIERS = ["Most capable", "Strong", "Balanced", "Fastest", "Other"] as const;
export type Tier = (typeof TIERS)[number];

/** Each family's ability tier. A new family name lands in "Other" until it is added here. */
const FAMILY_TIER: Record<string, Tier> = {
  fable: "Most capable",
  astra: "Most capable",
  opus: "Strong",
  sol: "Strong",
  sonnet: "Balanced",
  terra: "Balanced",
  haiku: "Fastest",
  luna: "Fastest",
};

/** How many families of each company the short menu shows. */
const SHORT_PER_COMPANY = 3;

export interface RankedModel extends ModelChoice {
  company: Company;
  family: string;
  version: number[];
  tier: Tier;
}

/** "Fable 5.2" → fable [5,2]; "GPT-6 Luna" → luna [6]; null for rows that aren't a model ("Default (recommended)"). */
export function parseModel(m: ModelChoice): RankedModel | null {
  const openai = /^gpt[-\s]?([\d.]+)\s+(\w+)/i.exec(m.label);
  if (openai) return finish(m, "OpenAI", openai[2], openai[1]);
  // "Opus" alone (the menu before Claude Code has answered) counts too, with no version.
  const anthropic = /^([a-z]+)(?:\s+([\d.]+))?$/i.exec(m.label.trim());
  if (anthropic) return finish(m, m.value.toLowerCase().startsWith("gpt") ? "OpenAI" : "Anthropic", anthropic[1], anthropic[2] ?? "");
  return null;
}

function finish(m: ModelChoice, company: Company, family: string, version: string): RankedModel {
  const f = family.toLowerCase();
  return { ...m, company, family: f, version: version ? version.split(".").map(Number) : [], tier: FAMILY_TIER[f] ?? "Other" };
}

/** Newer first: 5.2 before 5.1 before 5. */
export function compareVersion(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

const tierIndex = (t: Tier) => TIERS.indexOf(t);
// A short alias ("opus") and a full id for the same version: keep the alias, it follows updates.
const aliasFirst = (a: RankedModel, b: RankedModel) => Number(a.value.startsWith("claude-")) - Number(b.value.startsWith("claude-"));

/** Every model, newest first within each family. */
function ranked(models: ModelChoice[]): RankedModel[] {
  const out: RankedModel[] = [];
  const seen = new Set<string>();
  for (const m of models
    .map(parseModel)
    .filter((m): m is RankedModel => !!m)
    .sort((a, b) => a.family.localeCompare(b.family) || compareVersion(a.version, b.version) || aliasFirst(a, b))) {
    const key = `${m.company}/${m.family}/${m.version.join(".")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(m);
  }
  return out;
}

export interface MenuGroup {
  tier: Tier;
  models: RankedModel[];
}

/** The short menu: each company's newest version of its top families, grouped by tier, by name within a tier. */
export function shortMenu(models: ModelChoice[]): MenuGroup[] {
  const all = ranked(models);
  const picked: RankedModel[] = [];
  for (const company of ["Anthropic", "OpenAI"] as Company[]) {
    const newestPerFamily = new Map<string, RankedModel>();
    for (const m of all) if (m.company === company && !newestPerFamily.has(m.family)) newestPerFamily.set(m.family, m);
    picked.push(...[...newestPerFamily.values()].sort((a, b) => tierIndex(a.tier) - tierIndex(b.tier) || a.label.localeCompare(b.label)).slice(0, SHORT_PER_COMPANY));
  }
  return group(picked, (a, b) => a.label.localeCompare(b.label));
}

// A family's name for ordering, the same way its labels read ("Fable", "GPT Sol"), so neither company always comes first.
const familyName = (m: RankedModel) => (m.company === "OpenAI" ? `GPT ${m.family}` : m.family);

/** Every model, grouped by tier; within a tier, family by family (by name), newest first. */
export function allMenu(models: ModelChoice[]): MenuGroup[] {
  return group(ranked(models), (a, b) => familyName(a).localeCompare(familyName(b), undefined, { sensitivity: "base" }) || compareVersion(a.version, b.version));
}

function group(list: RankedModel[], order: (a: RankedModel, b: RankedModel) => number): MenuGroup[] {
  return TIERS.map((tier) => ({ tier, models: list.filter((m) => m.tier === tier).sort(order) })).filter((g) => g.models.length);
}

/** The models Up and Down cycle through: the short menu, in its order. */
export const cycleList = (models: ModelChoice[]): ModelChoice[] => shortMenu(models).flatMap((g) => g.models);

/**
 * Where a model sits in the cycle list: itself, or, for an older version the short menu leaves
 * out (Fable 5.1), its family's place there, so Up and Down move on from the right spot. -1 if neither.
 */
export function cycleIndex(list: ModelChoice[], value: string | null | undefined, label: string | null | undefined): number {
  const i = list.findIndex((m) => m.value === value || m.label === label);
  if (i >= 0 || !label) return i;
  const own = parseModel({ value: value ?? "", label, hint: "", current: false });
  return own ? list.findIndex((m) => parseModel(m)?.family === own.family && parseModel(m)?.company === own.company) : -1;
}
