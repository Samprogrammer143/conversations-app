// Persistent mode (Figma "Persistent & handoff" P1/P2): the goal a Codex chat keeps working
// towards, above the message box: working or resting, time and tokens so far, Pause, Resume, Clear.
import { Icon } from "../components/Icon";
import { Button } from "../components/controls";
import { api } from "../lib/api";
import { useStore } from "../lib/store";
import { SEP } from "../lib/format";
import type { ChatGoal } from "../../shared/types";

const tokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));
const duration = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : s >= 60 ? `${Math.floor(s / 60)} min` : `${s} s`);

const STATE: Record<string, string> = {
  paused: "Paused",
  blocked: "Blocked: it needs you",
  usageLimited: "Stopped: ChatGPT's usage limit is reached",
  budgetLimited: "Stopped: it reached its token budget",
};

export function GoalBar({ id, goal }: { id: string; goal: ChatGoal | null }) {
  const toast = useStore((s) => s.toast);
  if (!goal || goal.status === "complete") return null;
  const act = (a: "pause" | "resume" | "clear") => void api.chat.goal(id, a).catch((e: Error) => toast({ text: `Couldn't ${a} the goal: ${e.message}`, icon: "alert" }));
  const active = goal.status === "active";
  const state = active ? (goal.working ? "Working" : "Resting between checks, using no tokens") : (STATE[goal.status] ?? goal.status);
  const used = `${tokens(goal.tokensUsed)}${goal.tokenBudget ? ` of ${tokens(goal.tokenBudget)}` : ""} tokens`;
  return (
    <div className="banner accent goal-bar" role="status">
      <Icon name={active && !goal.working ? "moon" : "infinity"} />
      <div className="text">
        <span className="title">{`Goal: ${goal.objective.split("\n")[0].slice(0, 140)}`}</span>
        <span className="sub">{[state, goal.timeUsedSeconds ? duration(goal.timeUsedSeconds) : null, used].filter(Boolean).join(SEP)}</span>
      </div>
      {active ? (
        <Button kind="plain" onClick={() => act("pause")}>
          Pause
        </Button>
      ) : (
        // Resume can't help when the plan or the goal's budget is spent.
        goal.status !== "usageLimited" && goal.status !== "budgetLimited" && (
          <Button kind="plain" onClick={() => act("resume")}>
            Resume
          </Button>
        )
      )}
      <Button kind="plain" onClick={() => act("clear")}>
        Clear
      </Button>
    </div>
  );
}
