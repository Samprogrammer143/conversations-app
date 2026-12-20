// End-to-end: images in the chat, in the real app with stand-ins for both engines
// (helpers/fake-codex.mjs for `codex app-server`, helpers/fake-claude-sdk for Claude's Agent
// SDK), so nothing reaches a model. Everything runs in a scratch world (its own Claude and
// Codex folders, app data and sync home).
//   - a Codex chat: an image generation and a command that saves a PNG, each a thumbnail under
//     its step, the reply naming the copy adding nothing;
//   - a Claude chat: a PNG written with Write, a thumbnail under the step;
//   - a Claude chat starting a Codex agent that draws: its images under the agent's card;
//   - they survive a reload, open full size (Esc closes), and a file elsewhere can't be read.
//   node test/e2e/inline-images.e2e.mjs <scratch folder (its name must contain "e2e")> [screenshot folder]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratchArg = process.argv[2];
if (!scratchArg || !/e2e/i.test(path.basename(path.resolve(scratchArg)))) {
  console.error('Usage: node test/e2e/inline-images.e2e.mjs <scratch folder whose name contains "e2e"> [screenshot folder]');
  process.exit(2);
}
const T = path.resolve(scratchArg);
// A PNG outside every place a chat's images may come from (the scratch world may be in the temp folder, which is one).
const outside = path.join(root, "resources", "icon.png");
const shots = process.argv[3] ? path.resolve(process.argv[3]) : null;
fs.rmSync(T, { recursive: true, force: true });
const work = path.join(T, "pigeon-loft");
const claudeDir = path.join(T, ".claude");
const codexHome = path.join(T, ".codex");
const dataDir = path.join(T, "data");
const syncHome = path.join(T, "sync");
for (const d of [work, claudeDir, codexHome, dataDir, syncHome]) fs.mkdirSync(d, { recursive: true });
if (shots) fs.mkdirSync(shots, { recursive: true });
const projectId = "folder:inline-images-e2e";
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
delete env.FAKE_IMAGE_FILE;
const app = await electron.launch({ args: [root], cwd: root, env, colorScheme: "dark", timeout: 60_000 });
let win = await app.firstWindow();
const watch = (w) => w.on("pageerror", (e) => check("no error in the window", false, e.message));
watch(win);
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
/** Waits for the chat to finish, saying yes to anything it asks on the way. */
const idle = (id) =>
  until(async () => {
    const s = await status(id);
    if (s?.permission) await win.evaluate((rid) => window.conversations.chat.respond(rid, "allow"), s.permission.requestId);
    return s && !["starting", "thinking", "running-tool", "writing", "waiting-approval"].includes(s.state) ? s : null;
  }, 40_000, "the chat to finish");
/** The thumbnails in the open chat: where each is (under steps, a reply or an agent's card) and its picture's size. */
const thumbs = () =>
  win.evaluate(() =>
    [...document.querySelectorAll(".transcript .inline-image img")].map((img) => {
      const strip = img.closest(".inline-images");
      const before = strip?.previousElementSibling;
      return { under: before?.classList.contains("agent-pill") ? "agent" : before?.classList.contains("tools") || before?.classList.contains("code-block") ? "steps" : before?.classList.contains("prose") ? "reply" : String(before?.className), w: img.naturalWidth, h: img.naturalHeight, shown: img.getBoundingClientRect().width, title: img.closest("button")?.title ?? "" };
    }),
  );
const waitThumbs = (n, what) => until(async () => ((await thumbs()).length >= n ? thumbs() : null), 20_000, what);

try {
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setContentSize(1440, 900);
    w.show();
  });
  await win.waitForTimeout(3000);

  // 1. A Codex chat: an image generation, then a command that saves another picture.
  const c = await send(null, "draw art/pigeon.png", "gpt-6.3-astra", "auto");
  check("a Codex chat starts", c.ok && c.conversationId, JSON.stringify(c));
  const codexChat = c.conversationId;
  await open(codexChat);
  await idle(codexChat);
  let t = await waitThumbs(2, "the Codex chat's thumbnails");
  await win.waitForTimeout(800);
  t = await thumbs();
  check("two thumbnails: the generated image and the command's PNG, under the steps", t.length === 2 && t.every((x) => x.under === "steps"), JSON.stringify(t));
  check("the generated image is Codex's own file (in its generated images)", /generated_images/.test(t[0]?.title ?? "") && t[0]?.w === 640 && t[0]?.h === 400, JSON.stringify(t[0]));
  check("the command's PNG is the file in the chat's folder", /pigeon-loft[\\/]art[\\/]pigeon\.png$/.test(t[1]?.title ?? "") && t[1]?.w === 400, JSON.stringify(t[1]));
  check("no thumbnail is wider than 480 px", t.every((x) => x.shown <= 480.5), JSON.stringify(t.map((x) => x.shown)));
  const head = await win.evaluate(() => [...document.querySelectorAll(".tools-head")].map((b) => b.textContent).join(" | "));
  check("the steps read 'Made an image, ran ...'", /Made an image/.test(head), head);
  const reply = await win.evaluate(() => [...document.querySelectorAll(".claude .prose")].map((p) => p.textContent).pop());
  check("the reply is there, and naming the copy adds no second thumbnail of it", /Here's the pigeon/.test(reply ?? "") && t.length === 2, reply);
  await shot("codex-chat");

  // 2. Opened full size: the whole picture; Esc closes it.
  await win.click(".transcript .inline-image >> nth=0");
  await win.waitForSelector(".image-viewer .image-viewer-picture", { timeout: 5000 });
  await win.waitForTimeout(500);
  const viewer = await win.evaluate(() => {
    const img = document.querySelector(".image-viewer-picture");
    return { w: img?.naturalWidth, name: document.querySelector(".image-viewer-bar .ellipsis")?.textContent, buttons: [...document.querySelectorAll(".image-viewer-bar button")].map((b) => b.getAttribute("aria-label")) };
  });
  check("the viewer shows the whole picture, its name, Show in folder, Copy path and Close", viewer.w === 640 && /^ig_.*\.png$/.test(viewer.name ?? "") && viewer.buttons.join(",") === "Show in folder,Copy path,Close (Esc)", JSON.stringify(viewer));
  await shot("viewer");
  await win.keyboard.press("Escape");
  await win.waitForTimeout(300);
  check("Esc closes it", !(await win.evaluate(() => !!document.querySelector(".image-viewer"))));

  // 3. A Claude chat writes a PNG with Write.
  const cl = await send(null, "draw sketches/castle.png", "opus", "auto");
  check("a Claude chat starts", cl.ok && cl.conversationId, JSON.stringify(cl));
  const claudeChat = cl.conversationId;
  await open(claudeChat);
  await idle(claudeChat);
  await waitThumbs(1, "the Claude chat's thumbnail");
  await win.waitForTimeout(800);
  t = await thumbs();
  check("Claude's Write of a PNG: one thumbnail under the step (the reply naming it adds none)", t.length === 1 && t[0].under === "steps" && t[0].w === 520 && /castle\.png$/.test(t[0].title), JSON.stringify(t));
  check("the file is there", fs.existsSync(path.join(work, "sketches", "castle.png")));
  await shot("claude-chat");

  // 4. A Claude chat starts a Codex agent that draws: its pictures under the agent's card.
  const ag = await send(claudeChat, "start gpt-6.3-astra wait draw art/agent-pigeon.png", "opus", "auto");
  check("the agent starts", ag.ok, JSON.stringify(ag));
  await idle(claudeChat);
  await until(async () => (await thumbs()).filter((x) => x.under === "agent").length >= 1, 20_000, "the agent's thumbnails").catch(() => null);
  await win.waitForTimeout(800);
  t = await thumbs();
  const underAgent = t.filter((x) => x.under === "agent");
  check("the agent's images show under its card", underAgent.length >= 1, JSON.stringify(t));

  // 5. They survive a reload.
  await win.reload();
  await win.waitForTimeout(3000);
  await open(codexChat);
  t = await waitThumbs(2, "the Codex chat's thumbnails after a reload").catch(() => []);
  check("after a reload, the Codex chat's thumbnails are back", t.length === 2, JSON.stringify(t));
  await open(claudeChat);
  await win.waitForTimeout(1500);
  t = await waitThumbs(2, "the Claude chat's thumbnails after a reload").catch(() => []);
  check("after a reload, the Claude chat's thumbnails are back", t.some((x) => /castle\.png$/.test(x.title)) && t.some((x) => x.under === "agent"), JSON.stringify(t));
  await win.click(".transcript .inline-image >> nth=0");
  await win.waitForSelector(".image-viewer .image-viewer-picture", { timeout: 5000 });
  await win.waitForTimeout(400);
  check("and still open full size", (await win.evaluate(() => document.querySelector(".image-viewer-picture")?.naturalWidth)) === 520);
  await win.mouse.click(5, 450);
  await win.waitForTimeout(300);
  check("a click outside closes the viewer", !(await win.evaluate(() => !!document.querySelector(".image-viewer"))));

  // 6. Only the chat's own places: a PNG elsewhere, or a path that isn't whole, isn't read.
  const refused = await win.evaluate(
    (a) => Promise.all([window.conversations.list.inlineImage(a.id, { path: a.secret }), window.conversations.list.inlineImage(a.id, { path: "art/pigeon.png" }), window.conversations.list.inlineImage(a.id, { path: a.ok })]),
    { id: codexChat, secret: outside, ok: path.join(work, "art", "pigeon.png") },
  );
  check("a file outside the chat's places, or a relative path, can't be read; the chat's own can", refused[0] === null && refused[1] === null && !!refused[2]?.src, JSON.stringify(refused.map((r) => (r ? "image" : null))));
} catch (e) {
  check("no unexpected error", false, e.stack);
  await shot("failure").catch(() => {});
} finally {
  await app.close();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
