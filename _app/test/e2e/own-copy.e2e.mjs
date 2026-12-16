// End-to-end: "its own copy" (Figma W1/W2) with a real model (Claude's smallest), in a scratch
// git project. A new chat works on its own branch in a worktree; the project is untouched until
// you merge; the bar, the review and the merged line show; the chat carries on in the project
// afterwards; a clash with main stops the merge with nothing merged; Discard has Undo.
//   node test/e2e/own-copy.e2e.mjs <scratch folder> <screenshot folder>
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { collectE2eTranscripts, launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), "own-copy-e2e"));
const shots = path.resolve(process.argv[3] ?? path.join(root, "test-results"));
const MODEL = process.env.E2E_CLAUDE_MODEL ?? "haiku";
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${String(detail).slice(0, 300)})` : ""}`);
  if (!ok) failed++;
};
const git = (...args) => execFileSync("git", ["-C", scratch, ...args], { encoding: "utf8", windowsHide: true });

// A fresh project with one commit.
fs.rmSync(scratch, { recursive: true, force: true });
fs.mkdirSync(scratch, { recursive: true });
git("init", "-q", "-b", "main");
git("config", "user.name", "E2E");
git("config", "user.email", "e2e@example.com");
git("config", "core.autocrlf", "false");
fs.writeFileSync(path.join(scratch, "notes.txt"), "line one\nline two\n");
git("add", "-A");
git("commit", "-q", "-m", "first");

const app = await electron.launch({ args: [root], cwd: root, env: launchEnv(), colorScheme: "light", timeout: 60_000 });
const win = await app.firstWindow();
win.on("pageerror", (e) => console.log(`[page:error] ${e.message}`));
const copies = [];
try {
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setContentSize(1440, 900);
    w.show();
  });
  await win.waitForTimeout(2500);
  const projectId = "folder:own-copy-e2e";
  await win.evaluate(({ projectId, scratch }) => window.conversations.settings.get().then((s) => window.conversations.settings.set({ folders: { ...s.folders, [projectId]: scratch } })), { projectId, scratch });
  const status = (id) => win.evaluate((id) => window.conversations.chat.status(id), id);
  const getCopy = (id) => win.evaluate((id) => window.conversations.copy.get(id), id);
  async function waitTurn(id) {
    const t0 = Date.now();
    await win.waitForTimeout(800);
    while (Date.now() - t0 < 240_000) {
      const s = await status(id);
      if (s?.permission) await win.evaluate((rid) => window.conversations.chat.respond(rid, "allow"), s.permission.requestId);
      else if (s && (s.state === "idle" || s.state === "error")) return s;
      await win.waitForTimeout(500);
    }
    return { state: "timeout" };
  }
  const open = (id) => app.evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows()[0].webContents.send("event:open-conversation", id), id);
  const send = (id, text, extra = {}) => win.evaluate(({ id, text, projectId, model, extra }) => window.conversations.chat.send(id, text, { projectId, model, permissionMode: "acceptEdits", ...extra }), { id, text, projectId, model: MODEL, extra });

  // 0. Can this project have its own copy? A plain folder can't.
  check("a git project can have its own copy", (await win.evaluate((p) => window.conversations.copy.can(p, null), projectId)).ok);
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), "plain-e2e-"));
  const no = await win.evaluate((f) => window.conversations.copy.can(null, f), plain);
  check("a plain folder can't, and says why", !no.ok && /isn't a git project/.test(no.err ?? ""), JSON.stringify(no));

  // 1. A new chat in its own copy.
  const s1 = await send(null, "Create a file named hello.txt in the current folder containing exactly the word: hi. Then reply with just: done", { asBranch: true });
  check("a new chat starts in its own copy", s1.ok && !!s1.conversationId, JSON.stringify(s1));
  const id = s1.conversationId;
  await open(id);
  let st = await waitTurn(id);
  check("it answers", st.state === "idle", JSON.stringify(st.error ?? st.state));
  let c = await getCopy(id);
  copies.push(c?.branch);
  check("its copy is open, on a claude/ branch from main", c?.state === "open" && /^claude\//.test(c.branch) && c.base === "main", JSON.stringify(c));
  check("the change is in its copy", (c?.files ?? []).some((f) => f.file === "hello.txt" && f.added === 1), JSON.stringify(c?.files));
  check("the project is untouched", !fs.existsSync(path.join(scratch, "hello.txt")) && git("status", "--porcelain").trim() === "");
  check("it merges cleanly", c?.mergesCleanly === true);
  await win.waitForTimeout(1500);
  const sub = await win.locator(".detail-title .t2").textContent();
  check("the header says it is its own copy, with the branch", /Own copy of own-copy-e2e/.test(sub ?? "") && sub.includes(`branch ${c?.branch}`), sub);
  const meta = await win.locator(".row", { hasText: "own copy" }).count();
  check("the list says own copy", meta >= 1);
  await win.waitForSelector(".copy-bar", { timeout: 10_000 }).catch(() => {});
  const bar = await win.locator(".copy-bar").textContent().catch(() => "");
  check("the bar shows what changed, and that it merges cleanly", /1 file changed in its own copy/.test(bar) && /merges cleanly/.test(bar) && /Merge into main/.test(bar), bar);
  await win.screenshot({ path: path.join(shots, "own-copy-bar.png") });

  // 2. Review changes: the file, and its diff when opened.
  await win.locator(".copy-bar .btn", { hasText: "Review changes" }).click();
  await win.waitForSelector(".copy-review");
  await win.locator(".copy-file-row", { hasText: "hello.txt" }).click();
  await win.waitForSelector(".copy-review .diff-line.add", { timeout: 10_000 }).catch(() => {});
  const diff = await win.locator(".copy-review .diff-body").textContent().catch(() => "");
  check("the review lists the file, with its diff", /hi/.test(diff), diff);
  await win.screenshot({ path: path.join(shots, "own-copy-review.png") });
  await win.keyboard.press("Escape");
  check("Esc closes the review", (await win.locator(".copy-review").count()) === 0);

  // 3. Merge into main.
  await win.locator(".copy-bar .btn", { hasText: "Merge into main" }).click();
  await win.waitForSelector(".copy-line", { timeout: 30_000 }).catch(() => {});
  check("merged: the file is in the project", fs.existsSync(path.join(scratch, "hello.txt")) && /hi/.test(fs.readFileSync(path.join(scratch, "hello.txt"), "utf8")));
  check("as a merge commit on main", /Merge claude\//.test(git("log", "-1", "--format=%s")));
  c = await getCopy(id);
  check("its copy is removed, branch and folder", c?.state === "merged" && git("branch", "--list", "claude/*").trim() === "" && git("worktree", "list").trim().split("\n").length === 1, JSON.stringify(c));
  const line = await win.locator(".copy-line").textContent().catch(() => "");
  check("a quiet line in the chat says so", /Merged into main/.test(line) && /1 file/.test(line) && /own copy removed/.test(line), line);
  check("the bar is gone", (await win.locator(".copy-bar").count()) === 0);
  await win.screenshot({ path: path.join(shots, "own-copy-merged.png") });

  // 4. The chat carries on, in the project now.
  const s2 = await send(id, "Without using any tools, reply with just: still here");
  check("the chat carries on after the merge", s2.ok, JSON.stringify(s2));
  st = await waitTurn(id);
  check("and answers, in the project", st.state === "idle", JSON.stringify(st.error ?? st.state));

  // 5. A clash with main: nothing is merged; then Discard, with Undo.
  const s3 = await send(null, "Replace the text 'line two' in notes.txt with 'line two from the copy'. Then reply with just: done", { asBranch: true });
  check("a second chat in its own copy", s3.ok, JSON.stringify(s3));
  const id2 = s3.conversationId;
  await open(id2);
  st = await waitTurn(id2);
  check("it answers", st.state === "idle", JSON.stringify(st.error ?? st.state));
  c = await getCopy(id2);
  copies.push(c?.branch);
  check("the second copy has its change", (c?.files ?? []).some((f) => f.file === "notes.txt"), JSON.stringify(c?.files));
  if (!(c?.files ?? []).length) throw new Error("the model didn't make the change, so there is nothing to merge");
  fs.writeFileSync(path.join(scratch, "notes.txt"), "line one\nline two from main\n");
  git("commit", "-qam", "main changed the same line");
  await win.evaluate((id) => window.conversations.copy.get(id), id2);
  await open(id);
  await win.waitForTimeout(800);
  await open(id2);
  await win.waitForSelector(".copy-bar", { timeout: 15_000 }).catch(() => {});
  const head = git("rev-parse", "HEAD");
  await win.locator(".copy-bar .btn", { hasText: "Merge into main" }).click();
  await win.waitForSelector(".copy-clash", { timeout: 30_000 }).catch(() => {});
  const clash = await win.locator(".copy-clash").textContent().catch(() => "");
  check("a clash stops the merge, naming the file", /Can't merge by itself: notes.txt changed on main too/.test(clash) && /Nothing has been merged/.test(clash), clash);
  check("main is as it was", git("rev-parse", "HEAD") === head && git("status", "--porcelain").trim() === "");
  check("it offers the chat's model to sort it out", /Ask .+ to sort it out/.test(clash), clash);
  await win.screenshot({ path: path.join(shots, "own-copy-clash.png") });
  await win.locator(".copy-clash .btn", { hasText: "Not now" }).click();
  await win.waitForSelector(".copy-bar");
  await win.locator(".copy-bar .btn", { hasText: "Discard" }).click();
  await win.waitForTimeout(500);
  check("Discard asks nothing and offers Undo", (await win.locator(".toast", { hasText: "Own copy discarded" }).count()) === 1 && (await win.locator(".toast .btn, .toast button", { hasText: "Undo" }).count()) >= 1);
  await win.locator(".toast button", { hasText: "Undo" }).click();
  await win.waitForTimeout(500);
  check("Undo brings the bar back", (await win.locator(".copy-bar").count()) === 1);
  await win.locator(".copy-bar .btn", { hasText: "Discard" }).click();
  await win.waitForTimeout(11_500);
  c = await getCopy(id2);
  check("after 10 seconds its folder is gone, its work kept on its branch", c?.state === "discarded" && git("worktree", "list").trim().split("\n").length === 1 && /line two from the copy/.test(git("show", `${c?.branch}:notes.txt`)), JSON.stringify(c));
  const gone = await win.locator(".copy-line").textContent().catch(() => "");
  check("the chat says so, naming the branch", /Own copy discarded/.test(gone) && gone.includes(c?.branch ?? "?"), gone);
  check("main still has its own line", /line two from main/.test(fs.readFileSync(path.join(scratch, "notes.txt"), "utf8")));

  // 6. A new chat's "Works in" chip.
  await win.keyboard.press("Control+n");
  await win.waitForTimeout(1200);
  const chip = await win.locator('.chip[aria-label^="Works in"]').count();
  check("a new chat has the Works in chip", chip === 1);
  if (chip) {
    await win.locator('.chip[aria-label^="Works in"]').click();
    await win.waitForSelector(".menu.choice");
    const items = await win.locator(".menu.choice .menu-item").allTextContents();
    check("it offers this folder or its own copy", items.some((t) => /This folder/.test(t)) && items.some((t) => /Its own copy/.test(t)), items.join(" | "));
    check("its own copy says the .env files come along", items.some((t) => /\.env files come along/.test(t)), items.join(" | "));
    await win.screenshot({ path: path.join(shots, "own-copy-chip.png") });
    await win.keyboard.press("Escape");
  }
} catch (e) {
  check("no unexpected error", false, e.stack);
} finally {
  await app.close();
  collectE2eTranscripts(scratch);
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
