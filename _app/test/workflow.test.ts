// A workflow's stages and agents, from the events two real (tiny) runs sent: one that worked, and
// one with an agent that couldn't.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AgentTracker, workflowLogFile } from "../src/main/chat/agents";
import { workflowTitle } from "../src/main/chat/workflow";
import { agentBarText } from "../src/renderer/lib/agents";
import { countsOf, stagesOf, workflowLine, workflowStats } from "../src/renderer/lib/workflow";
import type { AgentRun } from "../src/shared/types";

const events = (name: string) => fs.readFileSync(path.join(__dirname, "fixtures", `${name}.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { subtype: string; [k: string]: unknown });
/** What the panel would show after each event. */
const play = (name: string) => {
  const t = new AgentTracker();
  const seen: AgentRun[] = [];
  for (const e of events(name)) if (t.handle(e)) seen.push(structuredClone(t.list()[0]));
  return { t, seen, last: t.list()[0] };
};

describe("a workflow", () => {
  it("is one run, with its stages known before its agents are", () => {
    const { t, seen, last } = play("workflow-done");
    expect(t.list()).toHaveLength(1);
    const first = seen.find((r) => r.workflow!.phases.length)!;
    expect(stagesOf(first.workflow!, true).map((s) => [s.title, s.counts])).toEqual([["Pick", "1 running, 1 waiting"], ["Join", "Not started"]]);
    expect(workflowLine(first)).toBe("Pick");
    expect(last).toMatchObject({ description: "Probe colours", status: "finished", workflow: { about: "Tiny test: three short agents in two stages" } });
    expect(last.workflow!.agents.map((a) => [a.label, a.status, a.steps])).toEqual([["pick:warm", "finished", 1], ["pick:cold", "finished", 1], ["join", "finished", 0]]);
    expect(workflowStats(last)).toBe("3 agents finished");
    expect(stagesOf(last.workflow!, false).map((s) => [s.counts, s.open])).toEqual([["2 done", false], ["1 done", false]]);
    // What an agent answered, for when its log can't be read.
    expect(t.result(last.workflow!.agents[2].id!)?.text).toBe("Amber-Blue");
  });

  it("says what an agent is doing, and which one failed and why", () => {
    const busy = play("workflow-done").seen.flatMap((r) => r.workflow!.agents.map((a) => a.line));
    expect(busy).toContain("Running sleep 6");
    const { last } = play("workflow-failed-agent");
    expect(last.workflow!.agents[1]).toMatchObject({ label: "breaks", status: "failed", line: expect.stringContaining("issue with the selected model") });
    expect(stagesOf(last.workflow!, false).map((s) => [s.title, s.counts, s.open])).toEqual([["Try", "1 done, 1 failed", true], ["Never", "No agents", false]]);
    expect(workflowStats(last)).toBe("1 of 2 agents finished");
    expect(agentBarText([last], {}, Date.now())).toMatchObject({ kind: "stopped", title: "Workflow finished", line: "1 agent failed" });
  });

  it("stopped, takes the agents it had going with it", () => {
    const t = new AgentTracker();
    const all = events("workflow-done");
    for (const e of all.slice(0, all.findIndex((e) => e.subtype === "task_progress") + 1)) t.handle(e);
    expect(t.running).toBe(1);
    t.stopAll();
    expect(t.list()[0].status).toBe("stopped");
    expect(t.list()[0].workflow!.agents.every((a) => a.status === "stopped")).toBe(true);
    // A late word on its agents doesn't start them again.
    t.handle(all.find((e) => e.subtype === "task_progress")!);
    expect(countsOf(t.list()[0].workflow!.agents)).toMatch(/^\d stopped$/);
  });

  it("without the list, or with one that makes no sense, stays as it was", () => {
    const t = new AgentTracker();
    const start = events("workflow-done").find((e) => e.subtype === "task_started")!;
    t.handle(start);
    for (const p of [undefined, "x", [null, 3, { type: "workflow_agent" }, { type: "other", index: 1 }]]) t.handle({ subtype: "task_progress", task_id: start.task_id, workflow_progress: p });
    expect(t.list()[0].workflow).toMatchObject({ phases: [], agents: [] });
    t.handle({ subtype: "task_progress", task_id: start.task_id, workflow_progress: [{ type: "workflow_agent", index: 1, agentId: "../../x", state: "progress", startedAt: 5 }] });
    expect(t.list()[0].workflow!.agents[0]).toMatchObject({ id: null, label: "Agent 1", phase: null, status: "running" });
    expect(stagesOf(t.list()[0].workflow!, true)).toMatchObject([{ title: "Agents", open: true }]);
  });

  it("is named by what Claude called it", () => {
    expect(workflowTitle("find-checkout-bugs")).toBe("Find checkout bugs");
    expect(workflowTitle("  ")).toBe("");
  });

  it("its agents' logs are found in its own folder", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wf-"));
    const f = path.join(dir, "chat", "subagents", "workflows", "wf_1", "agent-a1.jsonl");
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, "{}\n");
    expect(await workflowLogFile(path.join(dir, "chat.jsonl"), "a1")).toBe(f);
    expect(await workflowLogFile(path.join(dir, "chat.jsonl"), "a2")).toBeNull();
    expect(await workflowLogFile(path.join(dir, "none.jsonl"), "a1")).toBeNull();
    fs.rmSync(dir, { recursive: true });
  });
});
