// The Gemini models Antigravity offers this Google account (`agy models`), as the composer's
// menu takes them: one row per model with its effort levels, marked Google, kept for a few hours.
// Other companies' models Antigravity also offers on paid plans (Claude, GPT) are left out: the
// app reaches those through their own companies' plans.

import type { Effort, ModelChoice } from "../../shared/types";
import { agyInstall, runAgy } from "./locate";
import { log } from "../log";

const MAX_AGE_MS = 6 * 60 * 60 * 1000;
const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];
let cache: { at: number; models: ModelChoice[] } | null = null;
let asking: Promise<ModelChoice[]> | null = null;

/**
 * `agy models` lines ("gemini-helium-high\tGemini Helium (High)") → one choice per model:
 * the id without its effort ("gemini-helium"), named without it ("Gemini Helium").
 */
export function toChoices(text: string): ModelChoice[] {
  const byId = new Map<string, ModelChoice>();
  for (const line of text.split(/\r?\n/)) {
    const [slug, name] = line.split("\t").map((s) => s?.trim() ?? "");
    if (!slug || !name || !/^gemini/i.test(slug)) continue;
    const m = /^(.*?)-(low|medium|high|xhigh|max)$/i.exec(slug);
    const value = m ? m[1] : slug;
    const effort = (m?.[2].toLowerCase() ?? null) as Effort | null;
    const label = name.replace(/\s*\([^)]*\)\s*$/, "").trim();
    const row = byId.get(value) ?? { value, label, hint: "", current: true, company: "Google" as const, efforts: [] };
    if (effort && EFFORTS.includes(effort) && !row.efforts!.includes(effort)) row.efforts!.push(effort);
    byId.set(value, row);
  }
  for (const r of byId.values()) r.efforts!.sort((a, b) => EFFORTS.indexOf(a) - EFFORTS.indexOf(b));
  return [...byId.values()];
}

/** The known list now (empty when Antigravity isn't installed or signed in), refreshed in the background when old. */
export function knownAgyModels(): ModelChoice[] {
  if (agyInstall().path && (!cache || Date.now() - cache.at > MAX_AGE_MS)) void agyModels();
  return cache?.models ?? [];
}

/** Asks Antigravity (shared with anyone else asking). */
export function agyModels(): Promise<ModelChoice[]> {
  if (cache && Date.now() - cache.at < MAX_AGE_MS) return Promise.resolve(cache.models);
  asking ??= (async () => {
    try {
      const r = await runAgy(["models"], 60_000);
      const models = r.code === 0 ? toChoices(r.out) : [];
      if (models.length) cache = { at: Date.now(), models };
      else if (r.code !== 0) log("antigravity", `model list: ${(r.err || r.out).trim().slice(0, 200)}`);
      return models.length ? models : (cache?.models ?? []);
    } finally {
      asking = null;
    }
  })();
  return asking;
}

/** Forgets the list (after a sign-in or sign-out). */
export function forgetAgyModels() {
  cache = null;
}

/** "gemini-helium" → "Gemini Helium", "gemini-4-hydrogen-high" → "Gemini Hydrogen" (the menu's name, without the list). */
export function agyLabel(model: string): string {
  const m = /^gemini-(?:[\d.]+-)?([a-z]+)(?:-(?:low|medium|high|xhigh|max))?$/i.exec(model);
  return m ? `Gemini ${m[1].charAt(0).toUpperCase()}${m[1].slice(1).toLowerCase()}` : model;
}

/** A Gemini model id, as the app tells which engine answers a chat. */
export const GOOGLE_MODEL = /^gemini/i;
export const isAgyModel = (model: string | null | undefined): boolean => !!model && GOOGLE_MODEL.test(model);
