// The models Codex offers this ChatGPT account (`model/list`), as the composer's menu takes
// them: marked OpenAI, named the way the menu reads ("GPT-6 Luna"), kept for a few hours.

import type { Effort, ModelChoice } from "../../shared/types";
import { codexHub } from "./server";
import { codexInstall } from "./locate";
import { log } from "../log";

const MAX_AGE_MS = 6 * 60 * 60 * 1000;
/** `from`: the program that gave the list (a newer Codex may know newer models). */
let cache: { at: number; models: ModelChoice[]; from?: string | null } | null = null;
const current = () => !!cache && Date.now() - cache.at < MAX_AGE_MS && (!!codexHub.command || cache.from === codexInstall().path);
let asking: Promise<ModelChoice[]> | null = null;

const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];

/** "GPT-6-Luna" → "GPT-6 Luna"; anything else as it is. */
export function modelLabel(displayName: string, id: string): string {
  const m = /^gpt-([\d.]+)[-\s](\w+)$/i.exec(displayName.trim()) ?? /^gpt-([\d.]+)-(\w+)$/i.exec(id);
  return m ? `GPT-${m[1]} ${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()}` : displayName || id;
}

export interface RawModel {
  id?: string;
  model?: string;
  displayName?: string;
  description?: string;
  hidden?: boolean;
  supportedReasoningEfforts?: { reasoningEffort?: string }[];
}

/** Codex's list → menu choices; hidden ones left out. */
export function toChoices(list: RawModel[]): ModelChoice[] {
  return list
    .filter((m) => !m.hidden && (m.model || m.id))
    .map((m) => {
      const value = (m.model || m.id)!;
      return {
        value,
        label: modelLabel(m.displayName ?? "", value),
        hint: m.description ?? "",
        current: true,
        company: "OpenAI" as const,
        efforts: (m.supportedReasoningEfforts ?? []).map((e) => e.reasoningEffort as Effort).filter((e) => EFFORTS.includes(e)),
      };
    });
}

/** The known list now (empty when Codex isn't installed or signed in), refreshed in the background when old. */
export function knownCodexModels(): ModelChoice[] {
  if (codexInstall().path && !current()) void codexModels();
  return cache?.models ?? [];
}

/** Asks Codex (shared with anyone else asking). */
export function codexModels(): Promise<ModelChoice[]> {
  if (cache && current()) return Promise.resolve(cache.models);
  asking ??= (async () => {
    try {
      const s = await codexHub.get();
      const r = await s.request<{ data?: RawModel[] }>("model/list", {});
      const models = toChoices(r.data ?? []);
      if (models.length) cache = { at: Date.now(), models, from: codexHub.exe };
      return models;
    } catch (e) {
      log("codex", `model list: ${(e as Error).message}`);
      return cache?.models ?? [];
    } finally {
      asking = null;
    }
  })();
  return asking;
}

/** Forgets the list (after a sign-in or sign-out). */
export function forgetCodexModels() {
  cache = null;
}

/** An OpenAI model id, as the app tells which engine answers a chat. */
export const isCodexModel = (model: string | null | undefined, known: ModelChoice[] = cache?.models ?? []): boolean =>
  !!model && (OPENAI_MODEL.test(model) || known.some((m) => m.value === model));

/** OpenAI's model ids by their look (the window uses the same test to label replies). */
export const OPENAI_MODEL = /^(gpt-|o\d|codex)/i;
