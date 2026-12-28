// The setup's steps, by id (shared/guide.ts). A step without an entry here isn't shown or counted.
// A new one: its screen and words here; whether it's done, from the main process with
// guideFact("projects", () => ...) in main/setup/guide-ipc.ts, or api.guide.mark(id, "done").
import type { ComponentType } from "react";
import type { GuideState, GuideStepId, GuideWhy } from "../../../shared/guide";
import { computerWord } from "../../lib/platform";
import { AccountsStep } from "./Accounts";
import { AppsStep } from "./Apps";
import { ChatsStep, downloadShare } from "./Chats";
import { KeysStep } from "./Keys";
import { ProjectsStep } from "./Projects";
import { RestStep } from "./Rest";
import { COMPANY } from "./use";

export interface StepProps {
  state: GuideState;
  /** On to the next one (left undone, it stays on the card in the sidebar). */
  next(): void;
  /** Not now: the same, and written down as skipped. */
  skip(): void;
  /** (None on the first.) */
  back?: () => void;
  /** What the button to the next one says: "Next: your accounts", or "Done". */
  nextLabel: string;
}
export interface StepView {
  Screen: ComponentType<StepProps>;
  /** After "Next: ". */
  short: string;
  /** Its line on the card in the sidebar. */
  label(g: GuideState): string;
  /** What doesn't work without it. */
  without(g: GuideState): string;
}

export const STEPS: Partial<Record<GuideStepId, StepView>> = {
  accounts: {
    Screen: AccountsStep,
    short: "your accounts",
    label: (g) => (g.signedIn.length ? `Sign in to ${COMPANY[g.signedIn[0]].name}` : "Sign in to chat"),
    without: () => "Until then you can only read chats.",
  },
  chats: {
    Screen: ChatsStep,
    short: "your chats",
    label: (g) => (g.why === "new" ? "Keep your chats in sync" : "Bring your chats here"),
    without: (g) => {
      const d = g.download;
      const share = d && downloadShare(d);
      if (d?.phase === "failed") return "It stopped. Open it to try again.";
      if (d && d.phase !== "done") return share ? `On their way: ${Math.floor(share * 100)}%` : "On their way.";
      return g.why === "new" ? `Without it they stay on this ${computerWord()} only.` : `This ${computerWord()} doesn’t have the others’ chats yet.`;
    },
  },
  apps: {
    Screen: AppsStep,
    short: "your apps",
    label: () => "Connect your apps",
    without: () => "So your models and Percy can use them.",
  },
  keys: {
    Screen: KeysStep,
    short: "passwords and keys",
    label: () => "Get passwords and keys",
    without: () => "Until then you sign in to sites yourself.",
  },
  projects: {
    Screen: ProjectsStep,
    short: "your projects",
    label: (g) => (g.why === "new" ? "Choose projects to keep on every PC" : "Bring your projects here"),
    without: (g) => (g.why === "new" ? `Without it their files stay on this ${computerWord()} only.` : `Their files aren’t on this ${computerWord()} yet.`),
  },
  rest: {
    Screen: RestStep,
    short: "the rest of your setup",
    label: () => "Bring the rest of your setup",
    without: () => "Your servers, skills and Claude’s memory are only on your other PC.",
  },
};

const ORDER: Record<GuideWhy, GuideStepId[]> = {
  new: ["accounts", "chats", "apps", "keys", "projects"],
  another: ["chats", "accounts", "apps", "keys", "projects", "rest"],
  invited: ["chats", "accounts", "keys"],
};
export const orderOf = (g: GuideState): GuideStepId[] => ORDER[g.why ?? "new"];
/** Those that are shown on this PC, in order. */
export const stepsOf = (g: GuideState, views: Partial<Record<GuideStepId, unknown>> = STEPS): { id: GuideStepId; state: string }[] => orderOf(g).flatMap((id) => (views[id] ? g.steps.filter((s) => s.id === id) : []));
/** Where it opens: where it was, or the first that isn't done. */
export function openAt(g: GuideState, views?: Partial<Record<GuideStepId, unknown>>): GuideStepId | null {
  const list = stepsOf(g, views);
  return list.find((s) => s.id === g.at && s.state !== "done")?.id ?? list.find((s) => s.state === "waiting")?.id ?? list.find((s) => s.state !== "done")?.id ?? list[0]?.id ?? null;
}
/** The one after `id`, even when `id` itself has just gone. Done ones aren't gone through again (but who's signed in is always shown). */
export function after(g: GuideState, id: GuideStepId, views?: Partial<Record<GuideStepId, unknown>>): GuideStepId | null {
  const order = orderOf(g);
  const from = order.indexOf(id);
  return stepsOf(g, views).find((s) => order.indexOf(s.id) > from && (s.state !== "done" || s.id === "accounts"))?.id ?? null;
}
