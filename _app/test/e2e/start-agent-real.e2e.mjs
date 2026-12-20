// start_agent with real models (small, two short runs; it uses the plans): a Claude chat starts
// GPT-6 Luna to write a file, and a Codex chat starts Sonnet to write one, through the app, in
// a scratch folder. The chats run in the development sandbox and are moved out of your real
// chats afterwards.
//   node test/e2e/start-agent-real.e2e.mjs <scratch folder with "e2e" in its name> [folder for screenshots]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { collectE2eTranscripts, launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = path.resolve(process.argv[2] ?? "");
if (!process.argv[2] || !/e2e/i.test(path.basename(scratch))) {
  console.error('Usage: node test/e2e/start-agent-real.e2e.mjs <scratch folder whose name contains "e2e"> [screenshot folder]');
  process.exit(2);
}
const shots = process.argv[3] ? path.resolve(process.argv[3]) : null;
fs.mkdirSync(scratch, { recursive: true });
for (const f of ["hello.txt", "hi.txt"]) fs.rmSync(path.join(scratch, f), { force: true });
if (shots) fs.mkdirSync(shots, { recursive: true });
const CLAUDE = process.env.E2E_CLAUDE_MODEL ?? "sonnet";
const CODEX = process.env.E2E_CODEX_MODEL ?? "gpt-6-luna";
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${String(detail).slice(0, 400)})` : ""}`);
  if (!ok) failed++;
};

const app = await electron.launch({ args: [root], cwd: root, env: launchEnv(), colorScheme: "dark", timeout: 60_000 });
try {
  const win = await app.firstWindow();
  win.on("pageerror", (e) => check("no error in the window", false, e.message));
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setContentSize(1440, 900);
    w.show();
  });
  await win.waitForTimeout(2500);
  const projectId = "folder:start-agent-real-e2e";
  await win.evaluate(({ projectId, scratch }) => window.conversations.settings.get().then((s) => window.conversations.settings.set({ folders: { ...s.folders, [projectId]: scratch }, agentsStartModels: true, agentsStartClaude: true, agentsStartOpenAI: true })), { projectId, scratch });
  const models = await win.evaluate(() => window.conversations.chat.models());
  console.log("models:", models.map((m) => `${m.value}=${m.label}`).join(", "));

  /** One chat: sends the message, answers what it asks (never a destructive one), notes whether the live card showed. */
  async function run(model, text, file, word, shot) {
    const sent = await win.evaluate((a) => window.conversations.chat.send(null, a.text, { projectId: a.projectId, model: a.model, permissionMode: "auto" }), { text, model, projectId });
    check(`a ${model} chat starts`, sent.ok && sent.conversationId, JSON.stringify(sent));
    const id = sent.conversationId;
    await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows()[0].webContents.send("event:open-conversation", id), id);
    let card = false;
    const asked = [];
    const t0 = Date.now();
    let s = null;
    await win.waitForTimeout(1500);
    while (Date.now() - t0 < 360_000) {
      s = await win.evaluate((id) => window.conversations.chat.status(id), id);
      if (await win.evaluate(() => !!document.querySelector(".agent-card"))) card = true;
      if (s?.permission && !asked.some((p) => p.requestId === s.permission.requestId)) {
        asked.push(s.permission);
        await win.evaluate(({ rid, d }) => window.conversations.chat.respond(rid, d), { rid: s.permission.requestId, d: s.permission.destructive ? "deny" : "allow" });
      }
      if (s && (s.state === "idle" || s.state === "error") && !s.agents?.some((a) => a.status === "running") && Date.now() - t0 > 5000) break;
      await win.waitForTimeout(400);
    }
    await win.waitForTimeout(2500);
    console.log(`  asked: ${JSON.stringify(asked.map((p) => p.title))}`);
    console.log(`  status: ${JSON.stringify({ state: s?.state, error: s?.error, agents: s?.agents })}`);
    const agent = s?.agents?.find((a) => a.type === "start_agent");
    check(`${model}: the live card showed while it waited`, card);
    check(`${model}: the agent ran and finished`, agent?.status === "finished", JSON.stringify(agent));
    const content = fs.existsSync(path.join(scratch, file)) ? fs.readFileSync(path.join(scratch, file), "utf8") : null;
    check(`${model}: ${file} says ${word}`, !!content && content.includes(word), JSON.stringify(content));
    const reply = await win.evaluate(() => [...document.querySelectorAll(".claude")].map((c) => c.innerText).pop() ?? "");
    check(`${model}: the reply reports it`, reply.includes(word), reply.slice(-300));
    const pill = await win.evaluate(() => [...document.querySelectorAll(".agent-pill .tools-head")].map((b) => b.textContent).join(" | "));
    check(`${model}: the transcript has the agent's pill`, !!pill, pill);
    if (await win.locator(".agent-bar-open").count()) {
      await win.click(".agent-bar-open");
      await win.waitForSelector(".agent-panel", { timeout: 5000 }).catch(() => {});
      await win.waitForTimeout(1500);
      const panel = await win.evaluate(() => document.querySelector(".agent-panel")?.innerText ?? "");
      check(`${model}: the Agents panel shows it finished`, /Finished/.test(panel), panel.slice(0, 200));
    } else check(`${model}: the Agents panel shows it finished`, false, "no agents bar");
    if (shots) await win.screenshot({ path: path.join(shots, `${shot}.png`) });
    await win.keyboard.press("Escape").catch(() => {});
    return id;
  }

  await run(CLAUDE, "Use start_agent with model GPT-6 Luna (wait true) to write the word PIGEON into a file called hello.txt, then tell me what the file says.", "hello.txt", "PIGEON", "real-claude-starts-luna");
  await run(CODEX, "Use start_agent with model Sonnet 5.5 (wait true) to write the word CLAUDE into a file called hi.txt, then tell me what the file says.", "hi.txt", "CLAUDE", "real-codex-starts-sonnet");
} catch (e) {
  check("no error", false, e.stack ?? e.message);
} finally {
  await app.close().catch(() => {});
  try {
    console.log("moved out of your real chats:", JSON.stringify(collectE2eTranscripts(scratch)));
  } catch (e) {
    console.log("could not move the test chats:", e.message);
  }
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
