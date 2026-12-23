// The model menu's order (Figma: "Codex (for review)" C2 and the All models menu).
// Models are grouped by ability, not by company: a family's tier is fixed below,
// and a family's newest version is worked out from its version number, never from
// which ids Claude Code happens to give a short alias (it calls "fable" Fable 5.1
// while Fable 5.2 only appears as claude-fable-5-2).

import type { ModelChoice } from "./types";

export type Company = "Anthropic" | "OpenAI" | "Google";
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
  // Google's, as Antigravity names them ("Gemini Neon"): ordered like the elements, heaviest strongest.
  argon: "Most capable",
  neon: "Most capable",
  carbon: "Strong",
  helium: "Balanced",
  hydrogen: "Fastest",
};

/** Each company's mark, by its icon's name. */
export const LOGO: Record<Company, string> = { Anthropic: "logo-claude", OpenAI: "logo-openai", Google: "logo-gemini" };

/** Whose model an id is, by its look, when no list says. */
export function companyOfId(model: string): Company {
  return /^(gpt-|o\d|codex)/i.test(model) ? "OpenAI" : /^gemini/i.test(model) ? "Google" : "Anthropic";
}

/** How many families of each company the short menu shows. */
const SHORT_PER_COMPANY = 3;

/** Claude Code's own "use the recommended one" entry: not a model of its own, shown first under All models. */
export const DEFAULT_MODEL = "default";

export interface RankedModel extends ModelChoice {
  company: Company;
  family: string;
  version: number[];
  /** What follows the version ("(1M context)"): a variant of the same version, kept apart. */
  variant: string;
  tier: Tier;
}

/**
 * "Fable 5.2" → fable [5,2]; "GPT-6 Luna" → luna [6]; "Sonnet 5.5 (1M context)" → sonnet [5,5] with a
 * variant. A label of any other shape is still a model: it goes under "Other" by its own name, so
 * nothing Claude Code offers becomes unreachable. Null only for Default (recommended).
 */
export function parseModel(m: ModelChoice): RankedModel | null {
  if (m.value === DEFAULT_MODEL) return null;
  const label = m.label.trim();
  const company: Company = m.company ?? (/^gpt/i.test(m.value) || /^gpt/i.test(label) ? "OpenAI" : /^gemini/i.test(m.value) || /^gemini/i.test(label) ? "Google" : "Anthropic");
  const openai = /^gpt[-\s]?([\d.]+)\s+([a-z]+)(.*)$/i.exec(label);
  if (openai) return finish(m, company, openai[2], openai[1], openai[3]);
  // "Gemini Helium", "Gemini 4 Hydrogen": the element is the family.
  const gemini = /^gemini(?:\s+([\d.]+))?\s+([a-z]+)(.*)$/i.exec(label);
  if (gemini) return finish(m, company, gemini[2], gemini[1] ?? "", gemini[3]);
  // "Opus" alone (the menu before Claude Code has answered) counts too, with no version.
  const named = /^([a-z]+)(?:\s+(\d+(?:\.\d+)*))?(.*)$/i.exec(label);
  if (named && (named[2] || !named[3].trim())) return finish(m, company, named[1], named[2] ?? "", named[3]);
  return { ...m, company, family: label.toLowerCase(), version: [], variant: "", tier: "Other" };
}

function finish(m: ModelChoice, company: Company, family: string, version: string, rest: string): RankedModel {
  const f = family.toLowerCase();
  return { ...m, company, family: f, version: version ? version.split(".").map(Number) : [], variant: rest.trim(), tier: FAMILY_TIER[f] ?? "Other" };
}

/** Newer first: 5.2 before 5.1 before 5. */
export function compareVersion(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** The same model, whichever id names it (an alias and the full id of the same version). */
export function sameModel(a: RankedModel | null, b: RankedModel | null): boolean {
  return !!a && !!b && a.company === b.company && a.family === b.family && a.variant === b.variant && !compareVersion(a.version, b.version);
}

const tierIndex = (t: Tier) => TIERS.indexOf(t);
// A short alias ("opus") and a full id for the same version: keep the alias, it follows updates.
const aliasFirst = (a: RankedModel, b: RankedModel) => Number(a.value.startsWith("claude-")) - Number(b.value.startsWith("claude-"));
// The plain version before its variants ("Sonnet 5.5" before "Sonnet 5.5 (1M context)").
const plainFirst = (a: RankedModel, b: RankedModel) => Number(!!a.variant) - Number(!!b.variant) || a.variant.localeCompare(b.variant);

/** Every model, newest first within each family; one row per model, however many ids name it. */
function ranked(models: ModelChoice[]): RankedModel[] {
  const out: RankedModel[] = [];
  for (const m of models
    .map(parseModel)
    .filter((m): m is RankedModel => !!m)
    .sort((a, b) => a.family.localeCompare(b.family) || compareVersion(a.version, b.version) || plainFirst(a, b) || aliasFirst(a, b))) {
    if (out.some((x) => sameModel(x, m))) continue;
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
  const all = ranked(models).filter((m) => m.tier !== "Other");
  const picked: RankedModel[] = [];
  for (const company of ["Anthropic", "OpenAI", "Google"] as Company[]) {
    const newestPerFamily = new Map<string, RankedModel>();
    for (const m of all) if (m.company === company && !newestPerFamily.has(m.family)) newestPerFamily.set(m.family, m);
    picked.push(...[...newestPerFamily.values()].sort((a, b) => tierIndex(a.tier) - tierIndex(b.tier) || a.label.localeCompare(b.label)).slice(0, SHORT_PER_COMPANY));
  }
  return group(picked, (a, b) => a.label.localeCompare(b.label));
}

// A family's name for ordering, the same way its labels read ("Fable", "GPT Sol"), so neither company always comes first.
const familyName = (m: RankedModel) => (m.company === "OpenAI" ? `GPT ${m.family}` : m.company === "Google" ? `Gemini ${m.family}` : m.family);

/** Every model, grouped by tier; within a tier, family by family (by name), newest first. */
export function allMenu(models: ModelChoice[]): MenuGroup[] {
  return group(ranked(models), (a, b) => familyName(a).localeCompare(familyName(b), undefined, { sensitivity: "base" }) || compareVersion(a.version, b.version) || plainFirst(a, b));
}

function group(list: RankedModel[], order: (a: RankedModel, b: RankedModel) => number): MenuGroup[] {
  return TIERS.map((tier) => ({ tier, models: list.filter((m) => m.tier === tier).sort(order) })).filter((g) => g.models.length);
}

/**
 * The models Up and Down cycle through: the short menu, in its order. A list the short menu can't
 * make two of (only Default and custom ids, as with an API key) cycles through everything instead.
 */
export function cycleList(models: ModelChoice[]): ModelChoice[] {
  const short = shortMenu(models).flatMap((g) => g.models);
  return short.length >= 2 ? short : models;
}

/** Is this row the model chosen now (`value`), whichever id the row or the choice uses? */
export function isChosen(row: ModelChoice, value: string | null | undefined, models: ModelChoice[]): boolean {
  if (!value) return false;
  if (row.value === value) return true;
  const chosen = models.find((m) => m.value === value);
  return !!chosen && sameModel(parseModel(row), parseModel(chosen));
}

/**
 * The next model for Up (-1) or Down (+1), from the one chosen now. An older version the short
 * menu leaves out (Fable 5.1) goes, on Down, to its family's newest first, and on Up to the model
 * above that; a model with no place at all starts from either end.
 */
export function nextInCycle(list: ModelChoice[], value: string | null | undefined, label: string | null | undefined, step: 1 | -1): ModelChoice | null {
  if (list.length < 2) return null;
  const at = list.findIndex((m) => m.value === value || m.label === label || isChosen(m, value, list));
  if (at >= 0) return list[(at + step + list.length) % list.length];
  const own = label ? parseModel({ value: value ?? "", label, hint: "", current: false }) : null;
  const family = own ? list.findIndex((m) => { const p = parseModel(m); return !!p && p.family === own.family && p.company === own.company; }) : -1;
  if (family >= 0) return step > 0 ? list[family] : list[(family - 1 + list.length) % list.length];
  return list[step > 0 ? 0 : list.length - 1];
}

/**
 * Another company's model of the same ability (Opus 5.5 → GPT-6 Sol, GPT-6 Sol → Opus 5.5): its
 * newest version of a family in the same tier; failing that, the nearest tier, stronger first.
 * `skip` leaves out companies that can't take it (at their own limit, or not signed in); among the
 * rest, the same tier wins, then OpenAI, Anthropic and Google in that order. Null when none has models here.
 */
export function matchingModel(model: string, models: ModelChoice[], skip: Company[] = []): ModelChoice | null {
  const all = ranked(models);
  const company: Company = companyOfId(model);
  // A full id the list doesn't have ("claude-opus-5-5") reads as its family; Default as Opus, the default model.
  const fromId = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$)/i.exec(model);
  const label = model === DEFAULT_MODEL ? "Opus" : fromId ? `${fromId[1]} ${fromId[2]}${fromId[3] ? `.${fromId[3]}` : ""}` : model;
  const own = all.find((m) => m.value === model) ?? parseModel({ value: model === DEFAULT_MODEL ? "opus" : model, label, hint: "", current: false, company });
  if (!own) return null;
  const other = all.filter((m) => m.company !== own.company && !skip.includes(m.company) && m.tier !== "Other");
  if (!other.length) return null;
  const at = tierIndex(own.tier === "Other" ? "Strong" : own.tier);
  const order = [0, -1, 1, -2, 2, -3, 3].map((d) => at + d).filter((i) => i >= 0 && i < TIERS.length - 1);
  const companyRank = (c: Company) => (["OpenAI", "Anthropic", "Google"] as Company[]).indexOf(c);
  for (const t of order) {
    const inTier = other.filter((m) => tierIndex(m.tier) === t);
    if (inTier.length) return inTier.sort((a, b) => companyRank(a.company) - companyRank(b.company) || compareVersion(a.version, b.version) || a.label.localeCompare(b.label))[0];
  }
  return null;
}
