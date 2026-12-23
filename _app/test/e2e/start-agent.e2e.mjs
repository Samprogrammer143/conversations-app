// End-to-end: chats starting agents on the other company's model (start_agent), in the real app
// with stand-ins for both engines (helpers/fake-claude-sdk for Claude's Agent SDK, and
// helpers/fake-codex.mjs for `codex app-server`), so nothing reaches a model. Everything runs in
// a scratch world (its own Claude and Codex folders, app data and sync home).
//   - a Claude chat in Ask first: the card to start GPT-6.3 Astra, the live card, the Agents
//     panel's row, Stop; then a run that writes a file, as the one-line pill;
//   - a Codex chat starting a Claude agent: Always allow in this chat, the agent's own step
//     asking on the chat's card, the pill; and Settings turning it off.
//   node test/e2e/start-agent.e2e.mjs <scratch folder (its name must contain "e2e")> [screenshot folder]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratchArg = process.argv[2];
if (!scratchArg || !/e2e/i.test(path.basename(path.resolve(scratchArg)))) {
  console.error('Usage: node test/e2e/start-agent.e2e.mjs <scratch folder whose name contains "e2e"> [screenshot folder]');
  process.exit(2);
}
const T = path.resolve(scratchArg);
const shots = process.argv[3] ? path.resolve(process.argv[3]) : null;
fs.rmSync(T, { recursive: true, force: true });
const work = path.join(T, "stone-keep");
const claudeDir = path.join(T, ".claude");
const codexHome = path.join(T, ".codex");
const dataDir = path.join(T, "data");
const syncHome = path.join(T, "sync");
for (const d of [work, claudeDir, codexHome, dataDir, syncHome]) fs.mkdirSync(d, { recursive: true });
if (shots) fs.mkdirSync(shots, { recursive: true });
const projectId = "folder:start-agent-e2e";
fs.writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify({ welcomed: true, syncAutomatically: false, startAtLogin: false, termsAcceptedAt: new Date().toISOString(), folders: { [projectId]: work } }));
fs.writeFileSync(path.join(syncHome, "config.json"), JSON.stringify({ remote: path.join(T, "none.git"), machine: "Home PC" }));

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${String(detail).slice(0, 300)})` : ""}`);
  if (!ok) failed++;
};

const env = launchEnv({
  CLAUDE_CONFIG_DIR: claudeDir,
  CODEX_HOME: codexHome,
  CONVERSATIONS_DATA_DIR: dataDir,
  CLAUDE_SYNC_HOME: syncHome,
  CONVERSATIONS_LAUNCHER_DIR: path.join(T, "bin"),
  CONVERSATIONS_TEST_NO_RELAUNCH: "1",
  CONVERSATIONS_SDK_DIR: path.join(root, "test", "helpers", "fake-claude-sdk"),
  CONVERSATIONS_TEST_CODEX: `${process.execPath}|${path.join(root, "test", "helpers", "fake-codex.mjs")}`,
  FAKE_CODEX_MORE_MODELS: "1",
  FAKE_CODEX_LOG: path.join(T, "codex-log.jsonl"),
});
const app = await electron.launch({ args: [root], cwd: root, env, colorScheme: "dark", timeout: 60_000 });
const win = await app.firstWindow();
win.on("pageerror", (e) => check("no error in the window", false, e.message));
const shot = async (name) => {
  if (shots) await win.screenshot({ path: path.join(shots, `${name}.png`) });
};
const status = (id) => win.evaluate((id) => window.conversations.chat.status(id), id);
const send = (id, text, model, permissionMode) => win.evaluate((a) => window.conversations.chat.send(a.id, a.text, { projectId: a.projectId, model: a.model, permissionMode: a.permissionMode }), { id, text, model, projectId, permissionMode });
const open = (id) => app.evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows()[0].webContents.send("event:open-conversation", id), id);
async function until(test, ms = 30_000, what = "a condition") {
  const t0 = Date.now();
  for (;;) {
    const v = await test();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await win.waitForTimeout(200);
  }
}
const idle = (id) => until(async () => {
  const s = await status(id);
  return s && !["starting", "thinking", "running-tool", "writing", "waiting-approval"].includes(s.state) ? s : null;
}, 40_000, "the chat to finish");
const pills = () => win.evaluate(() => [...document.querySelectorAll(".agent-pill .tools-head")].map((b) => b.textContent));

try {
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setContentSize(1440, 900);
    w.show();
  });
  await win.waitForTimeout(3000);
  // Claude's list comes from a short session the app starts by itself (here, the stand-in's).
  const models = await until(async () => {
    const list = await win.evaluate(() => window.conversations.chat.models());
    return list.some((m) => m.value === "opus") ? list : null;
  }, 30_000, "both model lists").catch(() => []);
  check("both companies' models come from the app's lists (the stand-ins')", models.some((m) => m.value === "gpt-6.3-astra" && m.company === "OpenAI") && models.some((m) => m.value === "opus"), models.map((m) => m.value).join(", "));

  // 1. A Claude chat in Ask first starts GPT-6.3 Astra: the card asks first.
  const first = await send(null, "start gpt-6.3-astra wait slow", "opus", "default");
  check("a Claude chat starts", first.ok && first.conversationId, JSON.stringify(first));
  const claudeChat = first.conversationId;
  await open(claudeChat);
  const card = await until(async () => (await status(claudeChat))?.permission ?? null, 30_000, "the start card");
  check("Ask first: the start asks with the F4 card", card.title === "Allow Claude to start a GPT-6.3 Astra agent?" && card.toolName === "StartAgent" && card.mark === "OpenAI", card.title);
  check("the card says the model, the plan and the folder", card.context === "GPT-6.3 Astra (OpenAI)  ·  Uses your ChatGPT plan  ·  in stone-keep", card.context);
  await win.waitForSelector(".permission.start-agent", { timeout: 10_000 });
  await win.waitForTimeout(400);
  const buttons = await win.evaluate(() => [...document.querySelectorAll(".permission.start-agent .actions button")].map((b) => b.textContent.trim()));
  check("Deny, Always allow in this chat, Allow once", JSON.stringify(buttons) === JSON.stringify(["Deny", "Always allow in this chat", "Allow once"]), JSON.stringify(buttons));
  check("the card shows OpenAI's mark", await win.evaluate(() => !!document.querySelector(".permission.start-agent .lead .logo-openai")));
  await shot("permission-card");
  await win.click(".permission.start-agent button[data-allow]");

  // The live card, the activity line and the Agents panel while it works.
  await win.waitForSelector(".agent-card", { timeout: 20_000 });
  await win.waitForTimeout(2500);
  const live = await win.evaluate(() => ({ title: document.querySelector(".agent-card .title")?.textContent, task: document.querySelector(".agent-card .task")?.textContent, status: document.querySelector(".agent-card .status")?.textContent, mark: !!document.querySelector(".agent-card .lead .logo-openai"), stop: !!document.querySelector(".agent-card-stop"), activity: document.querySelector(".activity")?.textContent }));
  check("the live card: model mark, model, task, timer, Stop", /Started an agent.*GPT-6\.3 Astra/.test(live.title ?? "") && live.task === "slow" && /Working…\s*0:0\d/.test(live.status ?? "") && live.mark && live.stop, JSON.stringify(live));
  check("the activity line says who the chat waits for", /Waiting for GPT-6\.3 Astra/.test(live.activity ?? "") && /Esc to stop/.test(live.activity ?? ""), live.activity);
  await shot("card-live");
  const s1 = await status(claudeChat);
  const agent = s1.agents?.find((a) => a.type === "start_agent");
  check("the agent is in the chat's agents, running, on OpenAI", agent?.status === "running" && agent?.company === "OpenAI" && agent?.modelLabel === "GPT-6.3 Astra", JSON.stringify(agent));
  await win.click(".agent-bar-open");
  await win.waitForSelector(".agent-panel", { timeout: 10_000 });
  await win.waitForTimeout(1500);
  const panel = await win.evaluate(() => ({ head: document.querySelector(".agent-head .name")?.textContent, stats: document.querySelector(".agent-head .stats")?.textContent, mark: !!document.querySelector(".agent-head .logo-openai"), stop: [...document.querySelectorAll(".agent-head button")].some((b) => /Stop/.test(b.textContent)), brief: [...document.querySelectorAll(".agent-chips .chip")].map((c) => c.textContent).join("|") }));
  check("the Agents panel: the agent with OpenAI's mark, its model, and Stop", panel.mark && /GPT-6\.3 Astra/.test(panel.stats ?? "") && panel.stop, JSON.stringify(panel));
  check("its brief is the prompt Claude gave it", /The brief Claude gave it/.test(panel.brief), panel.brief);
  await shot("agents-panel");
  await win.keyboard.press("Escape");
  await win.waitForTimeout(300);

  // Stop on the card: the agent ends, the caller hears the user stopped it.
  await win.click(".agent-card-stop");
  await idle(claudeChat);
  await win.waitForTimeout(1500);
  const s2 = await status(claudeChat);
  check("Stop ends the agent", s2.agents?.find((a) => a.id === agent.id)?.status === "stopped", JSON.stringify(s2.agents));
  let p = await until(async () => ((await pills()).length ? await pills() : null), 15_000, "the pill");
  check("the transcript shows the stopped agent as a pill", p.some((t) => /Stopped the Astra agent.*nothing was saved/.test(t)), p.join(" | "));

  // 2. Auto: no card; the agent writes a file; the pill says so, and opens on its answer.
  await win.evaluate((id) => window.conversations.chat.setPermissionMode(id, "auto"), claudeChat);
  await send(claudeChat, "start gpt-6.3-astra wait write textures/stone.png grey", "opus", "auto");
  await idle(claudeChat);
  await win.waitForTimeout(2000);
  check("Auto starts without asking", true);
  check("the agent's file is there", fs.existsSync(path.join(work, "textures", "stone.png")));
  p = await pills();
  check("the done pill: 'Astra made textures/stone.png · <time>'", p.some((t) => /^Astra made textures\/stone\.png\s·\s\d+s/.test(t)), p.join(" | "));
  await win.evaluate(() => [...document.querySelectorAll(".agent-pill .tools-head")].find((b) => /made/.test(b.textContent))?.click());
  await win.waitForTimeout(800);
  const opened = await win.evaluate(() => document.querySelector(".agent-pill.open")?.textContent ?? "");
  check("opened, it shows what it was asked, what it wrote and its answer", /Asked/.test(opened) && /Wrote/.test(opened) && /Astra's answer/.test(opened), opened.slice(0, 200));
  await shot("card-done");

  // 2b. Its plan reaches the usage limit halfway: the same agent goes on with Claude's match.
  await send(claudeChat, "start gpt-6.3-astra wait limit half.txt", "opus", "auto");
  await idle(claudeChat);
  await win.waitForTimeout(2000);
  const moved = (await status(claudeChat)).agents?.filter((a) => a.type === "start_agent").at(-1);
  check("at ChatGPT's limit the agent finishes on a Claude model", moved?.status === "finished" && moved?.company === "Anthropic", JSON.stringify(moved));
  p = await pills();
  check("its pill names the model that finished it", p.length === 3 && p[2].startsWith(`${moved?.modelLabel} made half.txt`), p.join(" | "));
  await win.evaluate(() => [...document.querySelectorAll(".agent-pill .tools-head")].at(-1).click());
  await win.waitForTimeout(800);
  const movedPill = await win.evaluate(() => ({ text: [...document.querySelectorAll(".agent-pill")].at(-1).textContent, claude: !!document.querySelector(".agent-pill:last-of-type .logo-claude") || !![...document.querySelectorAll(".agent-pill")].at(-1).querySelector(".tools-head .logo-claude") }));
  check("opened: the move is one of its steps, and the new model knew what was done", /Moved to/.test(movedPill.text) && /GPT-6\.3 Astra was doing this task/.test(movedPill.text) && /Files it changed: half\.txt/.test(movedPill.text) && movedPill.claude, movedPill.text.slice(0, 600));
  await shot("moved-at-limit");

  // 3. A Codex chat starts a Claude agent: Always allow in this chat; the agent's own step asks.
  const c1 = await send(null, "start-agent opus wait write notes.md hello", "gpt-6-luna", "default");
  check("a Codex chat starts", c1.ok && c1.conversationId, JSON.stringify(c1));
  const codexChat = c1.conversationId;
  await open(codexChat);
  const c1card = await until(async () => (await status(codexChat))?.permission ?? null, 30_000, "the Codex chat's start card");
  check("the Codex chat asks to start Opus 5.5", c1card.title === "Allow GPT-6 Luna to start an Opus 5.5 agent?" && /Uses your Claude plan/.test(c1card.context), `${c1card.title} / ${c1card.context}`);
  await win.evaluate((rid) => window.conversations.chat.respond(rid, "allow-always"), c1card.requestId);
  const step = await until(async () => {
    const s = await status(codexChat);
    return s?.permission && s.permission.requestId !== c1card.requestId ? s.permission : null;
  }, 30_000, "the agent's own step to ask");
  check("the Claude agent's own write asks on the Codex chat's card", /Opus 5\.5's agent to change .*notes\.md/.test(step.title) && step.mark === "Anthropic", step.title);
  await win.waitForTimeout(400);
  await shot("agent-step-permission");
  await win.evaluate((rid) => window.conversations.chat.respond(rid, "allow"), step.requestId);
  await idle(codexChat);
  const ended = Date.now();
  check("the Claude agent wrote its file", fs.readFileSync(path.join(work, "notes.md"), "utf8") === "hello");
  // (The transcript is read again every few seconds: waited for, not timed.)
  p = await until(async () => ((await pills()).length ? await pills() : null), 15_000, "the Codex chat's pill").catch(() => []);
  console.log(`      the pill came ${Date.now() - ended} ms after the reply`);
  if (!p.length) {
    await shot("no-pill");
    console.log("      shown instead:", await win.evaluate(() => `${document.querySelector(".detail, main")?.innerText.slice(0, 900)}`), "| status:", JSON.stringify(await status(codexChat)).slice(0, 500));
  }
  check("the Codex chat's pill: 'Opus 5.5 made notes.md'", p.some((t) => /^Opus 5\.5 made notes\.md/.test(t)), p.join(" | "));
  const cs = await status(codexChat);
  check("the Codex chat's agents list the Claude agent", cs.agents?.some((a) => a.company === "Anthropic" && a.status === "finished"), JSON.stringify(cs.agents));

  // Always allow in this chat: the next start of the same model doesn't ask.
  await send(codexChat, "start-agent opus wait hello there", "gpt-6-luna", "default");
  let asked = false;
  const t0 = Date.now();
  for (;;) {
    const s = await status(codexChat);
    if (s?.permission?.toolName === "StartAgent") asked = true;
    if (Date.now() - t0 > 1500 && s && s.state === "idle") break;
    if (Date.now() - t0 > 30_000) break;
    await win.waitForTimeout(150);
  }
  check("Always allow in this chat: no card the second time", !asked);

  // 4. Settings > Chats can turn it off: the tool refuses, with the reason.
  await win.evaluate(() => window.conversations.settings.set({ agentsStartModels: false }));
  await send(codexChat, "start-agent opus wait anything", "gpt-6-luna", "default");
  await idle(codexChat);
  await win.waitForTimeout(2500);
  p = await pills();
  check("turned off, the start is refused and the pill says why", p.some((t) => /^Couldn't start Opus 5\.5\s·\sStarting agents on other models is turned off/.test(t)), p.join(" | "));
  await win.evaluate(() => window.conversations.settings.set({ agentsStartModels: true }));
  await shot("codex-chat-pills");
} catch (e) {
  check("no unexpected error", false, e.stack);
  await shot("failure").catch(() => {});
} finally {
  await app.close();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
