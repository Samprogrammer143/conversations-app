// start_agent: a chat starting an agent on another model. Checked with stand-in engines (nothing
// reaches a model): what the tool accepts, Settings, the Ask first card, the limits (4 running,
// two levels), waiting and not waiting, Stop, the tool server (JSON and event stream), and the
// result text the chat's card is drawn from.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/main/log", () => ({ log: () => {} }));

const start = await import("../src/main/agents/start");
const { startAgentServer } = await import("../src/main/agents/server");
const { formatResult, readResult, doneLine, took, clock, shortName } = await import("../src/shared/agent-call");
import type { AgentHost, Engine, EngineArgs, EngineOutcome } from "../src/main/agents/start";
import type { Decision } from "../src/main/validate";

const MODELS = [
  { value: "opus", label: "Opus 5.5", hint: "", current: true, company: "Anthropic" as const },
  { value: "sonnet", label: "Sonnet 5.5", hint: "", current: true, company: "Anthropic" as const },
  { value: "gpt-6.3-astra", label: "GPT-6.3 Astra", hint: "", current: true, company: "OpenAI" as const },
  { value: "gpt-6-luna", label: "GPT-6 Luna", hint: "", current: true, company: "OpenAI" as const },
];

/** A stand-in engine: each run is held until the test finishes it. */
function standIn({ canSetMode = true } = {}) {
  const runs: { args: EngineArgs; finish: (o: EngineOutcome) => void; stopped: boolean; modes: string[] }[] = [];
  const engine: Engine = (args) => {
    let finish!: (o: EngineOutcome) => void;
    const done = new Promise<EngineOutcome>((r) => (finish = r));
    const run = { args, finish, stopped: false, modes: [] as string[] };
    runs.push(run);
    return {
      done,
      stop: () => {
        run.stopped = true;
        finish({ status: "stopped", answer: null });
      },
      ...(canSetMode ? { setMode: (m: string) => void run.modes.push(m) } : {}),
    };
  };
  return { engine, runs };
}

let settings = { enabled: true, claude: true, openai: true, google: true };
let ready: (c: string) => Promise<string | null> = async () => null;
let claude = standIn();
let openai = standIn();
const asked: { title: string; mark?: string; context: string; body: string | null }[] = [];
let answer: Decision = "allow";

function host(mode: AgentHost["mode"] = "default", id = "11111111-2222-4333-8444-555555555555"): AgentHost {
  return {
    conversationId: id,
    cwd: "C:\\work\\stone-keep",
    machine: "Home PC",
    callerName: "Claude",
    mode,
    confirm: async (r) => {
      asked.push({ title: r.title, mark: r.mark, context: r.context, body: r.body });
      return answer;
    },
    transcript: () => null,
  };
}

const signal = () => new AbortController().signal;
const until = async (test: () => boolean, ms = 3000) => {
  const t0 = Date.now();
  while (!test()) {
    if (Date.now() - t0 > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
};

beforeEach(() => {
  start.resetAgentsForTests();
  settings = { enabled: true, claude: true, openai: true, google: true };
  ready = async () => null;
  claude = standIn();
  openai = standIn();
  asked.length = 0;
  answer = "allow";
  start.configureAgents({ models: async () => MODELS, settings: () => settings, ready: (c) => ready(c), engines: { Anthropic: claude.engine, OpenAI: openai.engine }, urlFor: (k) => `http://127.0.0.1:1/mcp/s/${k}`, switchOnLimit: () => false, signedIn: async () => true, moved: () => {} });
});

describe("start_agent: carrying on at a usage limit", () => {
  const atLimit = (answer: string | null = null): EngineOutcome => ({ status: "failed", answer, error: { kind: "limit", message: "You've hit your usage limit." } });
  const step = (id: string, what: string) => ({ id, kind: "read" as const, verb: "Read", verbNow: "Reading", what, pending: true, error: false, seconds: null });
  let google = standIn();
  const said: string[] = [];
  beforeEach(() => {
    google = standIn();
    said.length = 0;
    const models = [...MODELS, { value: "gemini-helium", label: "Gemini Helium", hint: "", current: true, company: "Google" as const }];
    start.configureAgents({ models: async () => models, engines: { Anthropic: claude.engine, OpenAI: openai.engine, Google: google.engine }, switchOnLimit: () => true, moved: (t) => said.push(t) });
  });

  it("the same agent goes on with another company's model, told what was done; the caller hears both", async () => {
    const h = start.registerAgentHost(() => host("acceptEdits"));
    const p = start.startAgent(h.key, { model: "opus", prompt: "Tidy the walls", name: "Walls" }, signal());
    await until(() => claude.runs.length === 1);
    const id = h.list()[0].id;
    const ev = claude.runs[0].args.events;
    ev.step(step("s1", "wall.ts"));
    ev.stepDone("s1", false);
    ev.step(step("s2", "gate.ts"));
    ev.file("C:\\work\\stone-keep\\wall.ts");
    claude.runs[0].finish(atLimit("The wall is done, the gate is next."));
    await until(() => openai.runs.length + google.runs.length === 1);
    expect(openai.runs).toHaveLength(1);
    const a = openai.runs[0].args;
    expect(a.model.company).toBe("OpenAI");
    expect(a.mode).toBe("acceptEdits");
    expect(a.prompt.startsWith("Tidy the walls\n")).toBe(true);
    expect(a.prompt).toMatch(/Opus 5\.5 was doing this task until its usage limit was reached/);
    expect(a.prompt).toMatch(/- Read wall\.ts\n- Read gate\.ts \(failed or cut off\)/);
    expect(a.prompt).toMatch(/Files it changed: wall\.ts/);
    expect(a.prompt).toMatch(/the gate is next/);
    // One agent all along, now shown on the new model; a late word from the old one is let go.
    expect(h.list()).toHaveLength(1);
    expect(h.list()[0]).toMatchObject({ id, status: "running", company: "OpenAI", model: a.model.value });
    ev.step(step("s9", "late.ts"));
    a.events.step(step("s1", "gate.ts"));
    a.events.stepDone("s1", false);
    a.events.file("gate.ts");
    const d = start.agentDetail(id)!;
    expect(d.brief).toBe("Tidy the walls");
    expect(d.steps.map((s) => s.verb + " " + s.what.split(":")[0])).toEqual(["Read wall.ts", "Read gate.ts", `Moved to ${a.model.label}`, "Read gate.ts"]);
    expect(d.steps[1].error).toBe(true);
    expect(d.steps[3].pending).toBe(false);
    openai.runs[0].finish({ status: "finished", answer: "All tidy." });
    const r = await p;
    expect(r.isError).toBe(false);
    expect(r.text).toContain(`It started on Opus 5.5. Pigeon moved it to ${a.model.label}`);
    expect(readResult(r.text)).toMatchObject({ label: a.model.label, outcome: "finished", id, files: ["wall.ts", "gate.ts"], answer: "All tidy.", reason: null });
    expect(said).toEqual([`Claude's usage limit is reached: the agent “Walls” carries on with ${a.model.label}`]);
  });

  it("one that had done nothing yet passes on just the prompt, without asking again in Ask first", async () => {
    const h = start.registerAgentHost(() => host("default"));
    void start.startAgent(h.key, { model: "opus", prompt: "Tidy", wait: false }, signal());
    await until(() => claude.runs.length === 1);
    expect(asked).toHaveLength(1);
    claude.runs[0].finish(atLimit());
    await until(() => openai.runs.length === 1);
    expect(openai.runs[0].args.prompt).toBe("Tidy");
    expect(openai.runs[0].args.mode).toBe("default");
    expect(asked).toHaveLength(1);
  });

  it("each company once: with every plan at its limit it fails, saying so", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    const p = start.startAgent(h.key, { model: "opus", prompt: "x" }, signal());
    await until(() => claude.runs.length === 1);
    claude.runs[0].finish(atLimit("Half done."));
    await until(() => openai.runs.length === 1);
    openai.runs[0].finish(atLimit());
    await until(() => google.runs.length === 1);
    expect(google.runs[0].args.prompt).toMatch(/Half done\./);
    google.runs[0].finish(atLimit());
    const r = await p;
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/no other plan has room/);
    expect(readResult(r.text)).toMatchObject({ outcome: "failed", label: "Gemini Helium", answer: "(Written by Opus 5.5 before its usage limit was reached:)\nHalf done." });
    // Nothing is left to suggest, so it isn't suggested.
    expect(r.text).not.toMatch(/you may suggest/);
    expect([claude.runs.length, openai.runs.length, google.runs.length]).toEqual([1, 1, 1]);
  });

  it("passes over a company that is off for agents, not signed in, or can't start", async () => {
    settings.openai = false;
    const h = start.registerAgentHost(() => host("auto"));
    void start.startAgent(h.key, { model: "opus", prompt: "x", wait: false }, signal());
    await until(() => claude.runs.length === 1);
    claude.runs[0].finish(atLimit());
    await until(() => google.runs.length === 1);
    settings.openai = true;
    start.configureAgents({ signedIn: async (c) => c !== "OpenAI" });
    void start.startAgent(h.key, { model: "opus", prompt: "x", wait: false }, signal());
    await until(() => claude.runs.length === 2);
    claude.runs[1].finish(atLimit());
    await until(() => google.runs.length === 2);
    expect(openai.runs).toHaveLength(0);
    // Found out only on starting: the next one takes it; with none left, the limit is what's said.
    start.configureAgents({ signedIn: async () => true });
    const p = start.startAgent(h.key, { model: "opus", prompt: "x" }, signal());
    await until(() => claude.runs.length === 3);
    claude.runs[2].finish(atLimit());
    await until(() => openai.runs.length === 1);
    openai.runs[0].finish({ status: "failed", answer: null, error: { kind: "missing", message: "ChatGPT isn't signed in on this PC" } });
    await until(() => google.runs.length === 3);
    google.runs[2].finish({ status: "failed", answer: null, error: { kind: "missing", message: "Antigravity isn't signed in" } });
    const r = await p;
    expect(readResult(r.text)).toMatchObject({ outcome: "failed", label: "Opus 5.5" });
    expect(r.text).toMatch(/^Opus 5\.5's usage limit is reached/m);
    expect(r.text).not.toMatch(/Pigeon moved it to/);
    expect(r.text).toMatch(/couldn't take over: ChatGPT isn't signed in on this PC/);
    // Neither got to work, so nobody was told that the task had moved to them.
    expect(said).toEqual([]);
    expect(start.agentDetail(readResult(r.text)!.id!)!.steps).toEqual([]);
  });

  it("a background agent the old model had started is named as stopped and not done; one that finished, by its id", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    void start.startAgent(h.key, { model: "opus", prompt: "Big task", wait: false }, signal());
    await until(() => claude.runs.length === 1);
    const key = claude.runs[0].args.agentsUrl!.split("/").pop()!;
    await start.startAgent(key, { model: "sonnet", prompt: "Count the bricks", name: "Bricks", wait: false }, signal());
    const cut = h.list().find((a) => a.description === "Bricks")!.id;
    await start.startAgent(key, { model: "sonnet", prompt: "Name the gates", name: "Gates", wait: false }, signal());
    const ended = h.list().find((a) => a.description === "Gates")!.id;
    claude.runs[2].finish({ status: "finished", answer: "Two gates." });
    await until(() => h.list().find((a) => a.id === ended)!.status === "finished");
    claude.runs[0].finish(atLimit());
    await until(() => openai.runs.length === 1);
    const note = openai.runs[0].args.prompt;
    expect(note).toMatch(/"Bricks" \(Sonnet 5\.5\), was stopped before it finished, so that work is NOT done\. It was asked: Count the bricks/);
    expect(note).toMatch(new RegExp(`"Gates" \\(Sonnet 5\\.5\\), finished: agent_result with id ${ended}`));
    const r = await start.agentResult(h.key, { id: cut }, signal());
    expect(r.text).toMatch(/moved to another model/);
    expect(r.text).not.toMatch(/by the user/);
  });

  it("what the first model wrote isn't lost when the next one fails, is stopped, or writes nothing", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    const ends: EngineOutcome[] = [{ status: "failed", answer: null, error: { kind: "other", message: "It broke." } }, { status: "stopped", answer: null }, { status: "finished", answer: "" }];
    for (const [i, end] of ends.entries()) {
      const p = start.startAgent(h.key, { model: "opus", prompt: "x" }, signal());
      await until(() => claude.runs.length === i + 1);
      claude.runs[i].finish(atLimit("FOUND: x.ts"));
      await until(() => openai.runs.length === i + 1);
      openai.runs[i].args.events.step(step("s1", "x.ts"));
      openai.runs[i].finish(end);
      const r = readResult((await p).text)!;
      expect(r.outcome).toBe(end.status);
      expect(r.answer).toMatch(/Written by Opus 5\.5 before its usage limit was reached:\)\nFOUND: x\.ts/);
    }
    expect(google.runs).toHaveLength(0);
  });

  it("one that fails before doing anything is passed over for the next", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    void start.startAgent(h.key, { model: "opus", prompt: "x", name: "T", wait: false }, signal());
    await until(() => claude.runs.length === 1);
    claude.runs[0].finish(atLimit());
    await until(() => openai.runs.length === 1);
    openai.runs[0].finish({ status: "failed", answer: null, error: { kind: "other", message: "model not available on your plan" } });
    await until(() => google.runs.length === 1);
    expect(said).toEqual([]);
    // The engine's own "Thinking" isn't the model at work yet.
    google.runs[0].args.events.line("Thinking");
    expect(said).toEqual([]);
    google.runs[0].args.events.step(step("s1", "x.ts"));
    expect(said).toEqual(["Claude's usage limit is reached: the agent “T” carries on with Gemini Helium"]);
  });

  it("in Ask first, it doesn't move to a model you said no to in this chat; the card says it may move", async () => {
    const probe = standIn();
    start.configureAgents({ engines: { Anthropic: claude.engine, OpenAI: probe.engine, Google: google.engine } });
    const h = start.registerAgentHost(() => host("default"));
    // Which one it would go to.
    void start.startAgent(h.key, { model: "opus", prompt: "x", wait: false }, signal());
    await until(() => claude.runs.length === 1);
    claude.runs[0].finish(atLimit());
    await until(() => probe.runs.length === 1);
    answer = "deny";
    await start.startAgent(h.key, { model: probe.runs[0].args.model.value, prompt: "x" }, signal());
    answer = "allow";
    void start.startAgent(h.key, { model: "opus", prompt: "y", wait: false }, signal());
    await until(() => claude.runs.length === 2);
    claude.runs[1].finish(atLimit());
    await until(() => google.runs.length === 1);
    expect(probe.runs).toHaveLength(1);
  });

  it("the whole chat goes along as it was at the start, to the next model too", async () => {
    let file = "C:/chat-1.jsonl";
    const h = start.registerAgentHost(() => ({ ...host("auto"), transcript: () => file }));
    void start.startAgent(h.key, { model: "opus", prompt: "x", context: "chat", wait: false }, signal());
    await until(() => claude.runs.length === 1);
    file = "C:/chat-2.jsonl";
    claude.runs[0].finish(atLimit());
    await until(() => openai.runs.length === 1);
    expect(openai.runs[0].args).toMatchObject({ context: "chat", transcript: "C:/chat-1.jsonl", conversationId: host().conversationId });
  });

  it("Stop, or the caller's request going, ends the wait between two models at once", async () => {
    start.configureAgents({ signedIn: () => new Promise<boolean>(() => {}) });
    const h = start.registerAgentHost(() => host("auto"));
    const ctl = new AbortController();
    const p = start.startAgent(h.key, { model: "opus", prompt: "x" }, ctl.signal);
    await until(() => claude.runs.length === 1);
    claude.runs[0].finish(atLimit());
    await until(() => h.list()[0].line === "Moving to another model");
    ctl.abort();
    const r = await p;
    expect(r.text).toMatch(/^Opus 5\.5 was stopped/);
    expect(r.text).not.toMatch(/moved it to/);
    expect(openai.runs).toHaveLength(0);
  });

  it("Stop on the reply while a card is open isn't a No to that model; starting it later ends an earlier No", async () => {
    let decide!: (d: Decision) => void;
    let mode: AgentHost["mode"] = "default";
    const h = start.registerAgentHost(() => ({ ...host(mode), confirm: () => new Promise<Decision>((r) => (decide = r)) }));
    const target = "gpt-6.3-astra";
    // Leave one OpenAI model, so the match is known.
    start.configureAgents({ models: async () => MODELS.filter((m) => m.value !== "gpt-6-luna") });
    const move = async (n: number) => {
      mode = "auto";
      void start.startAgent(h.key, { model: "opus", prompt: "x", wait: false }, signal());
      await until(() => claude.runs.length === n);
      claude.runs[n - 1].finish(atLimit());
      await until(() => !h.list().some((a) => a.status === "running" && a.company === "Anthropic"));
      mode = "default";
    };
    const stopped = start.startAgent(h.key, { model: target, prompt: "x" }, signal());
    await until(() => !!decide);
    h.stopAll();
    decide("deny");
    await stopped;
    await move(1);
    expect(openai.runs).toHaveLength(1);
    decide = undefined as unknown as typeof decide;
    const no = start.startAgent(h.key, { model: target, prompt: "x" }, signal());
    await until(() => !!decide);
    decide("deny");
    await no;
    await move(2);
    expect(openai.runs).toHaveLength(1);
    mode = "auto";
    void start.startAgent(h.key, { model: target, prompt: "x", wait: false }, signal());
    await until(() => openai.runs.length === 2);
    await move(3);
    expect(openai.runs).toHaveLength(3);
  });

  it("an agent cut off by the first move isn't forgotten when the second model is at its limit at once", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    void start.startAgent(h.key, { model: "opus", prompt: "x", wait: false }, signal());
    await until(() => claude.runs.length === 1);
    const key = claude.runs[0].args.agentsUrl!.split("/").pop()!;
    await start.startAgent(key, { model: "sonnet", prompt: "build the gate", name: "Gate", wait: false }, signal());
    claude.runs[0].finish(atLimit());
    await until(() => openai.runs.length === 1);
    openai.runs[0].finish(atLimit());
    await until(() => google.runs.length === 1);
    expect(google.runs[0].args.prompt).toMatch(/"Gate" \(Sonnet 5\.5\), was stopped before it finished, so that work is NOT done\. It was asked: build the gate/);
  });

  it("a second move says which cut-off work may have been done since; one the user stopped isn't named", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    void start.startAgent(h.key, { model: "opus", prompt: "x", wait: false }, signal());
    await until(() => claude.runs.length === 1);
    const key = claude.runs[0].args.agentsUrl!.split("/").pop()!;
    await start.startAgent(key, { model: "sonnet", prompt: "a", name: "First", wait: false }, signal());
    await start.startAgent(key, { model: "sonnet", prompt: "b", name: "Unwanted", wait: false }, signal());
    // Stopped by the user, and still winding down when the limit comes.
    h.stop(h.list().find((a) => a.description === "Unwanted")!.id);
    claude.runs[0].finish(atLimit());
    await until(() => openai.runs.length === 1);
    expect(openai.runs[0].args.prompt).toMatch(/"First"/);
    expect(openai.runs[0].args.prompt).not.toMatch(/"Unwanted"/);
    await start.startAgent(key, { model: "sonnet", prompt: "c", name: "Second", wait: false }, signal());
    openai.runs[0].args.events.step(step("s1", "x.ts"));
    openai.runs[0].finish(atLimit());
    await until(() => google.runs.length === 1);
    expect(google.runs[0].args.prompt).toMatch(/"Second" \(Sonnet 5\.5\), was stopped before it finished, so that work is NOT done/);
    expect(google.runs[0].args.prompt).toMatch(/"First" \(Sonnet 5\.5\), was stopped before it finished\. Another model has worked on the task since and may have done that work: check\./);
    expect(google.runs[0].args.prompt).not.toMatch(/"Unwanted"/);
  });

  it("one whose sign-in runs out after it had worked has failed; it isn't passed over", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    const p = start.startAgent(h.key, { model: "opus", prompt: "x" }, signal());
    await until(() => claude.runs.length === 1);
    claude.runs[0].finish(atLimit());
    await until(() => openai.runs.length === 1);
    openai.runs[0].args.events.step(step("s1", "x.ts"));
    openai.runs[0].finish({ status: "failed", answer: null, error: { kind: "missing", message: "ChatGPT isn't signed in on this PC" } });
    const r = readResult((await p).text)!;
    expect(r).toMatchObject({ outcome: "failed", reason: "ChatGPT isn't signed in on this PC" });
    expect(google.runs).toHaveLength(0);
  });

  it("Stop while it moves stops it: no other model starts; a stricter mode then is the one it goes on in", async () => {
    let let_go!: () => void;
    const held = () => new Promise<boolean>((r) => (let_go = () => r(true)));
    start.configureAgents({ signedIn: held });
    const h = start.registerAgentHost(() => host("auto"));
    const p = start.startAgent(h.key, { model: "opus", prompt: "x" }, signal());
    await until(() => claude.runs.length === 1);
    claude.runs[0].finish(atLimit());
    await until(() => !!let_go);
    expect(h.stop(h.list()[0].id)).toBe(true);
    let_go();
    expect((await p).text).toMatch(/was stopped by the user/);
    expect(openai.runs).toHaveLength(0);
    let_go = undefined as unknown as () => void;
    void start.startAgent(h.key, { model: "opus", prompt: "y", wait: false }, signal());
    await until(() => claude.runs.length === 2);
    claude.runs[1].finish(atLimit());
    await until(() => !!let_go);
    h.modeChanged("plan");
    let_go();
    await until(() => openai.runs.length === 1);
    expect(openai.runs[0].args.mode).toBe("plan");
  });

  it("Stop reaches the model that took over; the chat ending while it moves starts nothing", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    const p = start.startAgent(h.key, { model: "opus", prompt: "x" }, signal());
    await until(() => claude.runs.length === 1);
    claude.runs[0].finish(atLimit());
    await until(() => openai.runs.length === 1);
    h.stopAll();
    expect(openai.runs[0].stopped).toBe(true);
    expect((await p).text).toMatch(/was stopped by the user/);
    let let_go!: () => void;
    start.configureAgents({ signedIn: () => new Promise<boolean>((r) => (let_go = () => r(true))) });
    void start.startAgent(h.key, { model: "opus", prompt: "x", wait: false }, signal());
    await until(() => claude.runs.length === 2);
    claude.runs[1].finish(atLimit());
    await until(() => !!let_go);
    h.release();
    let_go();
    await new Promise((r) => setTimeout(r, 20));
    expect(openai.runs).toHaveLength(1);
  });

  it("agents it had started stop with the model that waited for them, and the new one can start its own", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    void start.startAgent(h.key, { model: "opus", prompt: "x", wait: false }, signal());
    await until(() => claude.runs.length === 1);
    const key = claude.runs[0].args.agentsUrl!.split("/").pop()!;
    await start.startAgent(key, { model: "sonnet", prompt: "child", wait: false }, signal());
    claude.runs[0].finish(atLimit());
    await until(() => openai.runs.length === 1);
    expect(claude.runs[1].stopped).toBe(true);
    const next = openai.runs[0].args.agentsUrl!.split("/").pop()!;
    expect((await start.startAgent(next, { model: "sonnet", prompt: "child 2", wait: false }, signal())).isError).toBe(false);
  });

  it("another failure isn't a limit: it doesn't move", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    const p = start.startAgent(h.key, { model: "opus", prompt: "x" }, signal());
    await until(() => claude.runs.length === 1);
    claude.runs[0].finish({ status: "failed", answer: null, error: { kind: "other", message: "It broke." } });
    expect((await p).text).toMatch(/It broke\./);
    expect(openai.runs).toHaveLength(0);
  });
});

describe("start_agent: what it accepts", () => {
  it("refuses a call without a model or a prompt, or with a bad wait or context", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    expect((await start.startAgent(h.key, { prompt: "x" }, signal())).text).toMatch(/Give model/);
    expect((await start.startAgent(h.key, { model: "opus" }, signal())).text).toMatch(/Give prompt/);
    expect((await start.startAgent(h.key, { model: "opus", prompt: "x", wait: "yes" }, signal())).text).toMatch(/wait must be/);
    expect((await start.startAgent(h.key, { model: "opus", prompt: "x", context: "all" }, signal())).text).toMatch(/context must be/);
    expect((await start.startAgent(h.key, { model: "opus", prompt: "x".repeat(100_001) }, signal())).text).toMatch(/too long/);
    expect(claude.runs.length).toBe(0);
  });

  it("names the models it can start when the model isn't one of the app's", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    const r = await start.startAgent(h.key, { model: "gpt-9", prompt: "x" }, signal());
    expect(r.isError).toBe(true);
    expect(r.text).toContain("GPT-6.3 Astra (gpt-6.3-astra)");
    expect(r.text).toContain("Opus 5.5 (opus)");
  });

  it("takes a model by its id or its name", async () => {
    expect(await start.resolveModel("GPT-6.3 Astra")).toMatchObject({ value: "gpt-6.3-astra", company: "OpenAI" });
    expect(await start.resolveModel("gpt-6.3-astra")).toMatchObject({ label: "GPT-6.3 Astra" });
    expect(await start.resolveModel("Opus 9")).toBeNull();
    expect(await start.resolveModel("opus")).toMatchObject({ label: "Opus 5.5", company: "Anthropic" });
  });

  it("refuses a key no chat has", async () => {
    expect((await start.startAgent("nobody-at-all", { model: "opus", prompt: "x" }, signal())).text).toMatch(/no active chat/);
  });
});

describe("start_agent: Settings", () => {
  it("refuses when Settings turned it off, and lists no models", async () => {
    settings.enabled = false;
    const h = start.registerAgentHost(() => host("auto"));
    const r = await start.startAgent(h.key, { model: "opus", prompt: "x" }, signal());
    expect(r.text).toMatch(/turned off in Pigeon \(Settings > Chats > Let agents start other models\)/);
    expect(await start.startableModels()).toEqual([]);
  });

  it("refuses one company's models when that switch is off, and still starts the other's", async () => {
    settings.openai = false;
    const h = start.registerAgentHost(() => host("auto"));
    const r = await start.startAgent(h.key, { model: "gpt-6.3-astra", prompt: "x", wait: false }, signal());
    expect(r.text).toMatch(/OpenAI models are turned off for agents/);
    expect((await start.startableModels()).map((m) => m.company)).toEqual(["Anthropic", "Anthropic"]);
    expect((await start.startAgent(h.key, { model: "opus", prompt: "x", wait: false }, signal())).isError).toBe(false);
  });

  it("starts a Gemini model on Google's engine, under Google's own switch", async () => {
    const google = standIn();
    const withGemini = [...MODELS, { value: "gemini-helium", label: "Gemini Helium", hint: "", current: true, company: "Google" as const }];
    start.configureAgents({ models: async () => withGemini, engines: { Anthropic: claude.engine, OpenAI: openai.engine, Google: google.engine } });
    const h = start.registerAgentHost(() => host("auto"));
    expect((await start.startAgent(h.key, { model: "Gemini Helium", prompt: "x", wait: false }, signal())).isError).toBe(false);
    expect(google.runs).toHaveLength(1);
    expect(claude.runs).toHaveLength(0);
    settings.google = false;
    expect((await start.startAgent(h.key, { model: "gemini-helium", prompt: "x", wait: false }, signal())).text).toMatch(/Gemini models are turned off for agents/);
    expect((await start.startableModels()).some((m) => m.company === "Google")).toBe(false);
  });

  it("says why when the engine can't start here (not signed in), and starts nothing", async () => {
    ready = async (c) => (c === "OpenAI" ? "ChatGPT isn't signed in on this PC" : null);
    const h = start.registerAgentHost(() => host("auto"));
    const r = await start.startAgent(h.key, { model: "gpt-6.3-astra", prompt: "x" }, signal());
    expect(r.text).toBe("Couldn't start GPT-6.3 Astra: ChatGPT isn't signed in on this PC. Nothing was started. Tell the user, or pick another model.");
    expect(openai.runs.length).toBe(0);
  });
});

describe("start_agent: asking first", () => {
  it("in Ask first, the first start of a model asks with the model's card; Deny starts nothing", async () => {
    answer = "deny";
    const h = start.registerAgentHost(() => host("default"));
    const r = await start.startAgent(h.key, { model: "gpt-6.3-astra", prompt: "Make a stone texture" }, signal());
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/said no to starting GPT-6.3 Astra/);
    expect(asked[0]).toMatchObject({ title: "Allow Claude to start a GPT-6.3 Astra agent?", mark: "OpenAI", body: "Make a stone texture" });
    expect(asked[0].context).toBe("GPT-6.3 Astra (OpenAI)  ·  Uses your ChatGPT plan  ·  in stone-keep");
    expect(openai.runs.length).toBe(0);
  });

  it("Allow once asks again next time; Always allow in this chat doesn't, for that model", async () => {
    const h = start.registerAgentHost(() => host("default"));
    await start.startAgent(h.key, { model: "opus", prompt: "a", wait: false }, signal());
    await start.startAgent(h.key, { model: "opus", prompt: "b", wait: false }, signal());
    expect(asked.length).toBe(2);
    expect(asked[0].title).toBe("Allow Claude to start an Opus 5.5 agent?");
    answer = "allow-always";
    await start.startAgent(h.key, { model: "opus", prompt: "c", wait: false }, signal());
    await start.startAgent(h.key, { model: "opus", prompt: "d", wait: false }, signal());
    expect(asked.length).toBe(3);
    // Another model still asks (once there's room: four are running).
    claude.runs[0].finish({ status: "finished", answer: null });
    await until(() => h.running() === 3);
    await start.startAgent(h.key, { model: "sonnet", prompt: "e", wait: false }, signal());
    expect(asked.length).toBe(4);
  });

  it("Accept edits and Auto don't ask to start", async () => {
    for (const mode of ["acceptEdits", "auto"] as const) {
      const h = start.registerAgentHost(() => host(mode, `11111111-2222-4333-8444-00000000000${mode.length}`));
      expect((await start.startAgent(h.key, { model: "opus", prompt: "x", wait: false }, signal())).isError).toBe(false);
    }
    expect(asked.length).toBe(0);
    expect(claude.runs.map((r) => r.args.mode)).toEqual(["acceptEdits", "auto"]);
  });

  it("the agent's own steps ask on the chat's card", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    await start.startAgent(h.key, { model: "opus", prompt: "x", wait: false }, signal());
    const d = await claude.runs[0].args.confirm({ toolName: "Bash", title: "Allow Opus 5.5's agent to run a command?", context: "", body: "rm x", consequence: null, destructive: false, allowAlways: true }, signal());
    expect(d).toBe("allow");
    expect(asked.at(-1)?.title).toBe("Allow Opus 5.5's agent to run a command?");
  });
});

describe("start_agent: the chat's mode changing", () => {
  it("a stricter chat mode reaches running agents and the agents they start; an engine that can't change is stopped", async () => {
    openai = standIn({ canSetMode: false });
    start.configureAgents({ engines: { Anthropic: claude.engine, OpenAI: openai.engine } });
    let mode: AgentHost["mode"] = "auto";
    const h = start.registerAgentHost(() => ({ ...host("auto"), mode }));
    await start.startAgent(h.key, { model: "opus", prompt: "level 1", wait: false }, signal());
    await start.startAgent(h.key, { model: "gpt-6-luna", prompt: "other", wait: false }, signal());
    expect(asked.length).toBe(0);
    // The user tightens the chat to Ask first.
    mode = "default";
    h.modeChanged("default");
    expect(claude.runs[0].modes).toEqual(["default"]);
    expect(openai.runs[0].stopped).toBe(true);
    // The caller is told why, not that the user pressed Stop.
    const luna = h.list().find((a) => a.company === "OpenAI")!;
    await until(() => h.list().find((a) => a.id === luna.id)!.status === "stopped");
    const told = (await start.agentResult(h.key, { id: luna.id }, signal())).text;
    expect(told).toMatch(/^GPT-6 Luna was stopped after \d+s/);
    expect(told).toMatch(/permission mode became stricter \(Ask first\)/);
    expect(readResult(told)?.outcome).toBe("stopped");
    // Loosening it again doesn't loosen the agent.
    mode = "auto";
    h.modeChanged("auto");
    expect(claude.runs[0].modes).toEqual(["default"]);
    // What the agent starts now works in the stricter mode, and asks first.
    const key1 = claude.runs[0].args.agentsUrl!.split("/").pop()!;
    await start.startAgent(key1, { model: "sonnet", prompt: "level 2", wait: false }, signal());
    expect(asked.map((a) => a.title)).toEqual(["Allow Opus 5.5 to start a Sonnet 5.5 agent?"]);
    expect(claude.runs[1].args.mode).toBe("default");
    expect(start.stricter("auto", "plan")).toBe("plan");
    expect(start.stricter("acceptEdits", "default")).toBe("default");
  });

  it("the chat ending forgets its agents and its Always allow answers", async () => {
    answer = "allow-always";
    const h = start.registerAgentHost(() => host("default", "11111111-2222-4333-8444-999999999999"));
    await start.startAgent(h.key, { model: "opus", prompt: "x", wait: false }, signal());
    const id = h.list()[0].id;
    h.release();
    await until(() => !start.isStartedAgent(id));
    expect(start.hasKey(h.key)).toBe(false);
    const again = start.registerAgentHost(() => host("default", "11111111-2222-4333-8444-999999999999"));
    await start.startAgent(again.key, { model: "opus", prompt: "y", wait: false }, signal());
    expect(asked.length).toBe(2);
  });
});

describe("start_agent: limits", () => {
  it("runs at most 4 agents at once in a chat", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    for (let i = 0; i < 4; i++) expect((await start.startAgent(h.key, { model: i % 2 ? "opus" : "gpt-6-luna", prompt: `task ${i}`, wait: false }, signal())).isError).toBe(false);
    const r = await start.startAgent(h.key, { model: "opus", prompt: "fifth", wait: false }, signal());
    expect(r.text).toMatch(/already has 4 agents running/);
    // One finishes: there's room again.
    claude.runs[0].finish({ status: "finished", answer: "done" });
    await until(() => h.running() === 3);
    expect((await start.startAgent(h.key, { model: "opus", prompt: "fifth", wait: false }, signal())).isError).toBe(false);
  });

  it("an agent may start one more level, and that one can't start any", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    await start.startAgent(h.key, { model: "opus", prompt: "level 1", wait: false }, signal());
    const url1 = claude.runs[0].args.agentsUrl!;
    expect(url1).toMatch(/\/mcp\/s\//);
    const key1 = url1.split("/").pop()!;
    expect((await start.startAgent(key1, { model: "gpt-6-luna", prompt: "level 2", wait: false }, signal())).isError).toBe(false);
    // The second level gets no tool address at all.
    expect(openai.runs[0].args.agentsUrl).toBeNull();
    // Its agents show in the chat's panel too.
    expect(h.list().map((a) => a.prompt)).toEqual(["level 1", "level 2"]);
  });

  it("an agent's own start says who asks", async () => {
    const h = start.registerAgentHost(() => host("default"));
    answer = "allow-always";
    await start.startAgent(h.key, { model: "gpt-6.3-astra", prompt: "level 1", wait: false }, signal());
    const key1 = openai.runs[0].args.agentsUrl!.split("/").pop()!;
    await start.startAgent(key1, { model: "opus", prompt: "level 2", wait: false }, signal());
    expect(asked.map((a) => a.title)).toEqual(["Allow Claude to start a GPT-6.3 Astra agent?", "Allow Astra to start an Opus 5.5 agent?"]);
  });
});

describe("start_agent: waiting, the background, Stop", () => {
  it("waits for the answer, with the files it changed and how long it took", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    const p = start.startAgent(h.key, { model: "gpt-6.3-astra", prompt: "Make a texture", name: "Stone texture" }, signal());
    await until(() => openai.runs.length === 1);
    expect(h.list()[0]).toMatchObject({ description: "Stone texture", status: "running", company: "OpenAI", modelLabel: "GPT-6.3 Astra", wait: true });
    const run = openai.runs[0];
    run.args.events.step({ id: "s1", kind: "command", verb: "Ran", verbNow: "Running", what: "python tile.py", pending: true, error: false, seconds: null });
    run.args.events.file("C:\\work\\stone-keep\\textures\\stone.png");
    run.args.events.stepDone("s1", false);
    const id = h.list()[0].id;
    expect(start.agentDetail(id)).toMatchObject({ brief: "Make a texture", total: 1 });
    run.finish({ status: "finished", answer: "Saved textures/stone.png." });
    const r = await p;
    expect(r.isError).toBe(false);
    const read = readResult(r.text)!;
    expect(read).toMatchObject({ label: "GPT-6.3 Astra", outcome: "finished", id, files: ["textures/stone.png"], answer: "Saved textures/stone.png." });
    expect(doneLine(read)).toBe("Astra made textures/stone.png");
  });

  it("in the background: an id at once, the answer from agent_result", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    const r = await start.startAgent(h.key, { model: "opus", prompt: "Review it", wait: false }, signal());
    const bg = readResult(r.text)!;
    expect(bg.outcome).toBe("background");
    expect((await start.agentResult(h.key, { id: bg.id }, signal())).text).toMatch(/still working/);
    const waiting = start.agentResult(h.key, { id: bg.id, wait: true }, signal());
    claude.runs[0].finish({ status: "finished", answer: "Two bugs." });
    expect(readResult((await waiting).text)).toMatchObject({ outcome: "finished", answer: "Two bugs." });
    expect((await start.agentResult(h.key, { id: "sa-nothing" }, signal())).text).toMatch(/no agent sa-nothing/);
  });

  it("Stop from the panel ends the agent; the caller is told the user stopped it", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    const p = start.startAgent(h.key, { model: "gpt-6.3-astra", prompt: "slow" }, signal());
    await until(() => openai.runs.length === 1);
    expect(start.stopAgentById(h.list()[0].id)).toBe(true);
    const r = await p;
    expect(r.isError).toBe(true);
    expect(readResult(r.text)?.outcome).toBe("stopped");
    expect(r.text).toMatch(/was stopped by the user/);
    expect(h.list()[0].status).toBe("stopped");
  });

  it("stopping the caller's reply (its request goes) stops the agent it waits for; stopAll stops the rest", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    const ctl = new AbortController();
    const p = start.startAgent(h.key, { model: "opus", prompt: "slow" }, ctl.signal);
    await start.startAgent(h.key, { model: "gpt-6-luna", prompt: "background", wait: false }, signal());
    await until(() => claude.runs.length === 1);
    ctl.abort();
    expect((await p).text).toMatch(/stopped by the user/);
    expect(claude.runs[0].stopped).toBe(true);
    h.stopAll();
    expect(openai.runs[0].stopped).toBe(true);
  });

  it("with switching off, a usage limit says so and tells the caller not to switch on its own", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    const p = start.startAgent(h.key, { model: "gpt-6.3-astra", prompt: "x" }, signal());
    await until(() => openai.runs.length === 1);
    openai.runs[0].finish({ status: "failed", answer: null, error: { kind: "limit", message: "You've hit your usage limit." } });
    const r = await p;
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Astra's usage limit is reached \(your ChatGPT plan\)/);
    expect(r.text).toMatch(/turned off in Settings/);
    expect(r.text).toMatch(/don't switch on your own/);
    expect(claude.runs).toHaveLength(0);
  });

  it("the chat ending stops its agents", async () => {
    const h = start.registerAgentHost(() => host("auto"));
    await start.startAgent(h.key, { model: "opus", prompt: "x", wait: false }, signal());
    h.release();
    expect(claude.runs[0].stopped).toBe(true);
  });
});

describe("the tool server", () => {
  it("lists the tools with the app's models, and answers a call as JSON or as an event stream", async () => {
    const server = await startAgentServer("test");
    start.configureAgents({ urlFor: (k) => server.urlFor(k) });
    try {
      const h = start.registerAgentHost(() => host("auto"));
      const post = (body: unknown, accept = "application/json") => fetch(h.url!, { method: "POST", headers: { "content-type": "application/json", accept }, body: JSON.stringify(body) });
      const list = await (await post({ jsonrpc: "2.0", id: 1, method: "tools/list" })).json();
      expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(["start_agent", "agent_result", "connect_app"]);
      expect(list.result.tools[0].description).toContain("GPT-6.3 Astra (gpt-6.3-astra, OpenAI)");
      const call = { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "start_agent", arguments: { model: "opus", prompt: "x" } } };
      const res = await post(call, "application/json, text/event-stream");
      expect(res.headers.get("content-type")).toMatch(/event-stream/);
      await until(() => claude.runs.length === 1);
      claude.runs[0].finish({ status: "finished", answer: "ok" });
      const text = await res.text();
      const data = JSON.parse(text.split("\n").find((l) => l.startsWith("data: "))!.slice(6));
      expect(readResult(data.result.content[0].text)?.answer).toBe("ok");
      // An address no chat has: no tools.
      const strangerUrl = h.url!.slice(0, h.url!.lastIndexOf("/") + 1) + "nobody-at-all-0000";
      const stranger = await (await fetch(strangerUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/list" }) })).json();
      expect(stranger.error?.code).toBe(-32001);
      // Another program, without the secret: nothing.
      expect((await fetch(h.url!.replace(/\/mcp\/[^/]+\//, "/mcp/wrong/"), { method: "POST", body: "{}" })).status).toBe(404);
    } finally {
      server.close();
    }
  });
});

describe("the tool's schema", () => {
  it("model is required, one of the app's ids (with their names in the description); no enum when there are none", async () => {
    const { agentTools } = await import("../src/main/agents/server");
    const [tool] = await agentTools();
    expect(tool.inputSchema.required).toContain("model");
    const model = tool.inputSchema.properties.model as { enum?: string[]; description: string };
    expect(model.enum).toEqual(["opus", "sonnet", "gpt-6.3-astra", "gpt-6-luna"]);
    expect(model.description).toContain("gpt-6-luna (GPT-6 Luna, OpenAI)");
    expect(model.description).toContain("opus (Opus 5.5, Anthropic)");
    settings.openai = false;
    expect(((await agentTools())[0].inputSchema.properties.model as { enum?: string[] }).enum).toEqual(["opus", "sonnet"]);
    settings.enabled = false;
    expect("enum" in ((await agentTools())[0]!.inputSchema.properties.model as object)).toBe(false);
    // Names are still accepted by the server.
    settings.enabled = true;
    settings.openai = true;
    const h = start.registerAgentHost(() => host("auto"));
    expect((await start.startAgent(h.key, { model: "GPT-6 Luna", prompt: "x", wait: false }, signal())).isError).toBe(false);
  });
});

describe("the result text", () => {
  it("reads back what it wrote, for each ending", () => {
    const f = formatResult({ label: "GPT-6.3 Astra", outcome: "stopped", ms: 31_000, id: "sa-1", files: [], answer: null });
    expect(readResult(f)).toMatchObject({ outcome: "stopped", took: "31s", files: [] });
    expect(doneLine(readResult(f)!)).toBe("Stopped the Astra agent");
    const failed = formatResult({ label: "Opus 5.5", outcome: "failed", ms: 5000, id: "sa-2", files: ["a.ts", "b.ts"], answer: null, reason: "Claude Code stopped." });
    expect(readResult(failed)).toMatchObject({ outcome: "failed", reason: "Claude Code stopped.", files: ["a.ts", "b.ts"] });
    expect(readResult("The user said no to starting Opus 5.5.")).toBeNull();
    expect(took(72_000)).toBe("1m 12s");
    expect(clock(42_000)).toBe("0:42");
    expect(shortName("GPT-6.3 Astra")).toBe("Astra");
    expect(shortName("Opus 5.5")).toBe("Opus 5.5");
  });
});
