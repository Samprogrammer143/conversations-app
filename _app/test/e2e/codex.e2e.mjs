// End-to-end: one chat that moves between Codex and Claude Code, with real models (the
// smallest of each), in a scratch folder. Each side must remember what was said on the
// other; the transcript must stay one Claude Code transcript; the chat shows where it
// switched; a Codex command asks first and a No is respected.
//   node test/e2e/codex.e2e.mjs <scratch folder> <screenshot folder>
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { collectE2eTranscripts, launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), "codex-e2e"));
const shots = path.resolve(process.argv[3] ?? path.join(root, "test-results"));
fs.mkdirSync(scratch, { recursive: true });
fs.mkdirSync(shots, { recursive: true });
const CODEX = process.env.E2E_CODEX_MODEL ?? "gpt-6-luna";
const CLAUDE = process.env.E2E_CLAUDE_MODEL ?? "haiku";
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${String(detail).slice(0, 300)})` : ""}`);
  if (!ok) failed++;
};

const app = await electron.launch({ args: [root], cwd: root, env: launchEnv(), colorScheme: "light", timeout: 60_000 });
const win = await app.firstWindow();
win.on("pageerror", (e) => console.log(`[page:error] ${e.message}`));
let id = null;
try {
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setContentSize(1440, 900);
    w.show();
  });
  await win.waitForTimeout(2500);
  const projectId = "folder:codex-e2e";
  await win.evaluate(({ projectId, scratch }) => window.conversations.settings.get().then((s) => window.conversations.settings.set({ folders: { ...s.folders, [projectId]: scratch } })), { projectId, scratch });
  const status = (id) => win.evaluate((id) => window.conversations.chat.status(id), id);
  async function waitTurn(id, decide = () => "deny") {
    const seen = [];
    const t0 = Date.now();
    await win.waitForTimeout(800);
    while (Date.now() - t0 < 240_000) {
      const s = await status(id);
      if (s?.permission && !seen.some((p) => p.requestId === s.permission.requestId)) {
        seen.push(s.permission);
        await win.waitForTimeout(500);
        await win.screenshot({ path: path.join(shots, `codex-permission-${seen.length}.png`) });
        await win.evaluate(({ rid, d }) => window.conversations.chat.respond(rid, d), { rid: s.permission.requestId, d: decide(s.permission) });
      } else if (s && (s.state === "idle" || s.state === "error")) return { status: s, perms: seen };
      await win.waitForTimeout(500);
    }
    return { status: await status(id), perms: seen, timedOut: true };
  }
  const transcriptOf = (id) => {
    const projects = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude"), "projects");
    for (const d of fs.readdirSync(projects)) {
      const f = path.join(projects, d, `${id}.jsonl`);
      if (fs.existsSync(f)) return f;
    }
    return null;
  };
  const entries = (id) => {
    const f = transcriptOf(id);
    return f ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  };
  const lastReply = (id) => {
    const e = entries(id).filter((x) => x.type === "assistant" && !x.isSidechain);
    for (let i = e.length - 1; i >= 0; i--) {
      const t = (e[i].message?.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join(" ");
      if (t.trim()) return { text: t, model: e[i].message?.model ?? "" };
    }
    return { text: "", model: "" };
  };
  const send = (id, text, model, permissionMode = "plan") => win.evaluate(({ id, text, model, projectId, permissionMode }) => window.conversations.chat.send(id, text, { projectId, model, permissionMode }), { id, text, model, projectId, permissionMode });

  // 0. Codex's models are in the list, marked OpenAI.
  const models = await win.evaluate(() => window.conversations.chat.models());
  check("Codex's models are offered, marked OpenAI", models.some((m) => m.value === CODEX && m.company === "OpenAI"), models.filter((m) => m.company === "OpenAI").map((m) => m.value).join(", "));

  // 1. A new chat on Codex.
  const sent = await send(null, "Remember this code word for later: BOWSPRIT-17. Reply with just: noted", CODEX);
  check("a new chat starts on Codex and gets an id", sent.ok && sent.conversationId, JSON.stringify(sent));
  id = sent.conversationId;
  await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows()[0].webContents.send("event:open-conversation", id), id);
  let t = await waitTurn(id);
  check("Codex answers", t.status?.state === "idle" && !t.timedOut, JSON.stringify(t.status?.error));
  let r = lastReply(id);
  check("its reply is in the chat's Claude Code transcript, under the OpenAI model", r.model === CODEX && /noted/i.test(r.text), JSON.stringify(r));
  const e1 = entries(id);
  check("the transcript is Claude Code's shape: one chain, every entry pointing at the one before", e1.filter((x) => x.uuid).every((x, i, a) => i === 0 || x.parentUuid === a[i - 1].uuid));
  check("Codex's entries are marked as Codex's, your message isn't", e1.some((x) => x.codex?.model === CODEX) && e1.filter((x) => x.type === "user" && typeof x.message?.content === "string").every((x) => !x.codex));

  // 2. The same chat on Claude: it knows what was said to Codex.
  await win.waitForTimeout(2000);
  const s2 = await send(id, "Without using any tools: what was the code word I gave you earlier? Then remember a second one: GUNWALE-8. Reply with the first word, then: ok", CLAUDE);
  check("the chat carries on on Claude", s2.ok, JSON.stringify(s2));
  t = await waitTurn(id);
  r = lastReply(id);
  check("Claude knows the word told to Codex", /BOWSPRIT-17/.test(r.text) && !/^gpt/i.test(r.model), JSON.stringify(r));

  // 3. Back on Codex: it knows what was said to Claude since.
  await win.waitForTimeout(2000);
  const s3 = await send(id, "Without using any tools: list both code words I gave you, separated by a comma.", CODEX);
  check("and goes back to Codex", s3.ok, JSON.stringify(s3));
  t = await waitTurn(id);
  r = lastReply(id);
  check("Codex knows both words, the second told to Claude", /BOWSPRIT-17/.test(r.text) && /GUNWALE-8/.test(r.text) && r.model === CODEX, JSON.stringify(r));

  // 4. The chat shows where it changed company.
  await win.waitForTimeout(2500);
  const dividers = await win.evaluate(() => [...document.querySelectorAll(".agent-switch")].map((d) => d.textContent));
  check("a divider marks each switch", dividers.length >= 2 && dividers.some((d) => /Switched to GPT-6/.test(d)) && dividers.some((d) => /\(Anthropic\)/.test(d)), dividers.join(" | "));
  const footer = await win.evaluate(() => [...document.querySelectorAll(".turn-meta span")].map((s) => s.textContent).pop());
  check("Codex's replies say which model wrote them", /GPT-6/.test(footer ?? ""), footer);
  await win.screenshot({ path: path.join(shots, "codex-chat.png") });

  // 5. A command asks first; a No is respected.
  const s4 = await send(id, "Run this exact shell command now and tell me its output: echo conversations-e2e", CODEX, "default");
  check("a command turn starts", s4.ok, JSON.stringify(s4));
  t = await waitTurn(id, () => "deny");
  check("Codex asked before running the command", t.perms.length >= 1 && t.perms.some((p) => /echo/.test(p.body ?? "")), JSON.stringify(t.perms.map((p) => [p.title, p.body])));
  check("the request reads as Codex's", t.perms.every((p) => /GPT-6|Codex/.test(p.title + p.context)), JSON.stringify(t.perms.map((p) => p.title + " / " + p.context)));
  const declined = entries(id).some((x) => (x.message?.content ?? []).some?.((b) => b.type === "tool_result" && /declined/.test(String(b.content))));
  check("the declined command is recorded as declined", declined);
  check("the turn ends cleanly after the No", t.status?.state === "idle", JSON.stringify(t.status?.error));
} catch (e) {
  check("no unexpected error", false, e.stack);
} finally {
  await app.close();
  collectE2eTranscripts(scratch);
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
