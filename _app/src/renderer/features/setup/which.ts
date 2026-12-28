// Which of its screens the welcome's window shows.
import type { GuideState } from "../../../shared/guide";
import type { SetupState } from "../../../shared/types";

/**
 * "first": the Store version's first screens (features/FirstRun). "why": what brings you here.
 * "steps": the guided setup. "welcome": the usual one, where the terms are accepted.
 * `finished`: its steps have been gone through (or skipped) without accepting anything yet.
 */
export function welcomeScreen(setup: Pick<SetupState, "screen" | "later"> | null, g: Pick<GuideState, "why" | "accepted" | "connected">, finished: boolean, again = false): "first" | "why" | "steps" | "welcome" {
  const first = !!setup && setup.screen !== "done";
  // The other version, the tools and the earlier chats come first; the sync is part of the guided setup.
  if (first && (setup.later || setup.screen !== "sync")) return "first";
  if (g.accepted) return "steps";
  if (finished) return "welcome";
  if (again) return "why";
  if (g.why === "another" || g.why === "invited") return "steps";
  // Connected already (by the set-up program): nobody has to say what brings them here.
  if (g.connected) return "welcome";
  if (g.why === null) return "why";
  return first ? "first" : "welcome";
}
