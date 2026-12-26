// How a chat feels, in the real app with a stand-in for Claude (helpers/fake-claude-sdk) and
// made-up chats: it opens at its newest message, sending goes to the bottom, a new chat shows your
// message at once, and a reply is written smoothly and never goes away again.
//   node test/e2e/chat-feel.e2e.mjs [shots dir]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";
import { picture } from "../helpers/png.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shots = process.argv[2] ? path.resolve(process.argv[2]) : null;
const T = fs.mkdtempSync(path.join(os.tmpdir(), "chat-feel-"));
const work = path.join(T, "stone-keep");
const claudeDir = path.join(T, "claude");
const dataDir = path.join(T, "data");
const syncHome = path.join(T, "sync");
for (const d of [work, claudeDir, dataDir, syncHome]) fs.mkdirSync(d, { recursive: true });
if (shots) fs.mkdirSync(shots, { recursive: true });
const projectId = "folder:chat-feel-e2e";
fs.writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify({ welcomed: true, syncAutomatically: false, startAtLogin: false, termsAcceptedAt: new Date().toISOString(), folders: { [projectId]: work } }));
fs.writeFileSync(path.join(syncHome, "config.json"), JSON.stringify({ remote: path.join(T, "none.git"), machine: "Home PC" }));

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${String(detail).slice(0, 400)})` : ""}`);
  if (!ok) failed++;
};

/** A long chat, with code, tables, lists and a picture of yours near its end. */
function makeChat(name, turns, minutesAgo) {
  const id = randomUUID();
  const dir = path.join(claudeDir, "projects", path.resolve(work).replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  let last = null;
  const lines = [];
  const t0 = Date.now() - minutesAgo * 60_000 - turns * 2000;
  const add = (type, message, i) => {
    const uuid = randomUUID();
    lines.push(JSON.stringify({ type, uuid, parentUuid: last, sessionId: id, cwd: work, timestamp: new Date(t0 + i * 1000).toISOString(), message }));
    last = uuid;
  };
  const png = picture([180, 142, 173], [136, 192, 208], 900, 700).toString("base64");
  for (let i = 0; i < turns; i++) {
    const ask = `${name} question ${i}: how does part ${i} work?`;
    add("user", { role: "user", content: i === turns - 2 ? [{ type: "text", text: ask }, { type: "image", source: { type: "base64", media_type: "image/png", data: png } }] : ask }, i * 2);
    const code = `\n\n\`\`\`ts\n${Array.from({ length: 6 + (i % 30) }, (_, k) => `const value${k} = compute(${k}); // ${name}`).join("\n")}\n\`\`\``;
    const table = "\n\n| Part | What it does |\n|---|---|\n| one | the first |\n| two | the second |";
    add("assistant", { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: `${name} answer ${i}. ${"It takes the words and works through them one at a time. ".repeat(1 + (i % 9))}${i % 3 === 0 ? code : ""}${i % 5 === 0 ? table : ""}` }] }, i * 2 + 1);
  }
  const file = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  // (Just written, it would be taken for a chat open in a terminal.)
  const then = new Date(Date.now() - minutesAgo * 60_000);
  fs.utimesSync(file, then, then);
  return id;
}
const A = makeChat("Alder", 160, 60);
const B = makeChat("Birch", 90, 70);
const C = makeChat("Cedar", 3, 80);

// (And a list as long as a real one.)
for (let i = 0; i < 400; i++) makeChat(`Fern ${i}`, 2, 200 + i * 30);

const env = launchEnv({
  CLAUDE_CONFIG_DIR: claudeDir,
  CONVERSATIONS_DATA_DIR: dataDir,
  CLAUDE_SYNC_HOME: syncHome,
  CONVERSATIONS_LAUNCHER_DIR: path.join(T, "bin"),
  CONVERSATIONS_TEST_NO_RELAUNCH: "1",
  CONVERSATIONS_SDK_DIR: path.join(root, "test", "helpers", "fake-claude-sdk"),
  FAKE_CLAUDE_START_MS: "2000",
});
const app = await electron.launch({ args: [root], cwd: root, env, colorScheme: "dark", timeout: 60_000 });
const win = await app.firstWindow();
win.on("pageerror", (e) => check("no error in the window", false, e.message));
const shot = async (name) => shots && win.screenshot({ path: path.join(shots, `${name}.png`) });
const gap = () => win.evaluate(() => {
  const el = document.querySelector(".detail .transcript");
  return el ? Math.round(el.scrollHeight - el.scrollTop - el.clientHeight) : null;
});
const open = (id) => win.evaluate((cid) => document.querySelector(`[data-id="${cid}"]`)?.click(), id);
const box = 'textarea[aria-label="Message"]';
/** Notes, every frame, what is on screen, until stopped. */
const record = () => win.evaluate(() => {
  const rec = { on: true, frames: [] };
  window.__rec = rec;
  const look = (t) => {
    if (!rec.on) return;
    const el = document.querySelector(".detail .transcript");
    const claudes = el ? [...el.querySelectorAll(".claude")] : [];
    const you = el ? [...el.querySelectorAll(".you .bubble")].map((b) => b.textContent) : [];
    const from = el ? [...el.querySelectorAll(".you")].pop() : null;
    // The reply to the last message: everything of Claude's after it.
    const reply = claudes.filter((c) => from && from.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING).flatMap((c) => [...c.querySelectorAll(".prose")]).map((p) => p.textContent).join("");
    rec.frames.push({ t, you: you.slice(-3), n: reply.length, paragraph0: reply.split("Paragraph 0 of").length - 1, gap: el ? Math.round(el.scrollHeight - el.scrollTop - el.clientHeight) : null });
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
});
const stop = () => win.evaluate(() => {
  window.__rec.on = false;
  return window.__rec.frames;
});
const idle = async (ms = 40_000) => {
  const t0 = Date.now();
  await win.waitForTimeout(500);
  while (Date.now() - t0 < ms) {
    if (!(await win.evaluate(() => !!document.querySelector(".composer button.send.stop, .activity")))) return;
    await win.waitForTimeout(150);
  }
  throw new Error("the reply never finished");
};
/** What a recording of a streamed reply says: the text going away, being there twice, standing still, slow frames. */
function streamed(frames, full) {
  let most = 0, lost = 0, lostMs = 0, still = 0, since = null, twice = 0, slow = 0, jump = 0;
  for (let i = 1; i < frames.length; i++) {
    const f = frames[i], p = frames[i - 1];
    if (f.n < most - 12) (lost = Math.max(lost, most - f.n)), (lostMs += f.t - p.t);
    if (f.paragraph0 > 1) twice++;
    if (f.t - p.t > 60) slow++;
    jump = Math.max(jump, f.n - Math.max(most, p.n));
    if (f.n !== p.n) since = f.t;
    else if (since !== null && f.n && f.n < full - 5) still = Math.max(still, f.t - since);
    most = Math.max(most, f.n);
  }
  return { lost, lostMs: Math.round(lostMs), twice, still: Math.round(still), slow, jump, frames: frames.length };
}

try {
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setContentSize(1280, 860);
    w.show();
  });
  await win.waitForSelector(`[data-id="${A}"]`, { timeout: 30_000 });
  await win.waitForTimeout(1500);

  // 1. Opening: at the newest message, also going back and forth, and leaving one half-loaded.
  const gaps = [];
  for (const [id, wait] of [[A, 900], [B, 900], [A, 60], [B, 60], [A, 900], [C, 500], [B, 40], [C, 40], [A, 1200], [B, 1200]]) {
    await open(id);
    await win.waitForTimeout(wait);
    if (wait >= 500) gaps.push(await gap());
  }
  check("a chat opens at its newest message", gaps.every((g) => g !== null && g <= 2), gaps.join(", "));
  // Away in the middle of reading older messages: the next chat is still at its end, with its own messages only.
  await open(A);
  await win.waitForTimeout(700);
  await win.evaluate(() => (document.querySelector(".detail .transcript").scrollTop = 0));
  await win.waitForTimeout(15);
  await open(B);
  await win.waitForTimeout(1200);
  const mixed = await win.evaluate(() => document.querySelector(".detail .transcript").textContent.includes("Alder"));
  check("...also when the last one was still loading older messages", (await gap()) <= 2 && !mixed, `gap ${await gap()}, the other chat's messages: ${mixed}`);

  // 2. Reading further up, then sending: down to the bottom, with the message there.
  await open(A);
  await win.waitForTimeout(700);
  await win.mouse.move(800, 400);
  await win.mouse.wheel(0, -2500);
  await win.waitForTimeout(500);
  const up = await gap();
  check("scrolling up stays up", up > 1000, up);
  await win.click(box);
  await win.fill(box, "stream 16");
  await record();
  const sentAt = await win.evaluate(() => performance.now());
  await win.press(box, "Enter");
  await win.waitForTimeout(700);
  check("sending goes to the bottom", (await gap()) <= 2, await gap());
  await shot("sent");
  await win.waitForTimeout(1500);
  await shot("streaming");
  await idle();
  await win.waitForTimeout(2500);
  let f = await stop();
  const seen = f.find((x) => x.you.includes("stream 16"));
  check("the message shows at once", !!seen && seen.t - sentAt < 250, seen ? `${Math.round(seen.t - sentAt)} ms` : "never");
  const gone = f.filter((x) => seen && x.t > seen.t && !x.you.includes("stream 16"));
  check("...and stays", !gone.length, `${gone.length} frames without it`);
  const full = f.at(-1).n;
  let s = streamed(f, full);
  check("the reply never goes away once written", s.lost === 0, JSON.stringify(s));
  check("the reply is never there twice", s.twice === 0, `${s.twice} frames`);
  check("it is written smoothly (no jumps, no standing still)", s.jump <= 30 && s.still < 200, `biggest step ${s.jump} characters, stood still ${s.still} ms`);
  check("the window keeps up while it is written", s.slow <= 3, `${s.slow} frames over 60 ms of ${s.frames}`);
  check("still at the bottom at the end", (await gap()) <= 2, await gap());
  await shot("done");

  // After a tool: its answer is there once, and stays once it has finished.
  await win.fill(box, "tool stream 5");
  await record();
  await win.press(box, "Enter");
  await win.waitForTimeout(1500);
  await idle();
  await win.waitForTimeout(3000);
  f = await stop();
  const tool = await win.evaluate(() => {
    const all = document.querySelector(".detail .transcript").textContent;
    return { live: document.querySelectorAll(".detail .claude.live").length, say: all.split("Let me read the file first").length - 1, end: [...document.querySelectorAll(".detail .claude")].at(-1).textContent.split("Paragraph 4 of the streamed reply").length - 1 };
  });
  check("a reply after a tool is there once", tool.live === 0 && tool.say === 1 && tool.end === 1, JSON.stringify(tool));
  s = streamed(f, f.at(-1).n);
  check("...at every moment", s.twice === 0 && s.lost === 0, JSON.stringify(s));

  // Away while it writes: its words don't come along to the next chat.
  await win.fill(box, "stream 12");
  await win.press(box, "Enter");
  await win.waitForTimeout(1500);
  await open(C);
  const strays = [];
  for (let i = 0; i < 12; i++) {
    strays.push(await win.evaluate(() => document.querySelector(".detail .transcript")?.textContent.includes("of the streamed reply") ?? false));
    await win.waitForTimeout(60);
  }
  check("another chat never shows this one's words", !strays.includes(true), strays.join(","));
  await open(A);
  await win.waitForTimeout(500);
  await idle();
  await win.waitForTimeout(1500);

  // The same words again: an older message with them isn't this one.
  await win.fill(box, "Alder question 159: how does part 159 work?");
  await record();
  await win.press(box, "Enter");
  await win.waitForTimeout(400);
  const same = (await stop()).filter((x) => x.you.at(-1) !== "Alder question 159: how does part 159 work?").length;
  check("a message with the same words as an earlier one shows too", same <= 12, `${same} frames without it`);
  await idle();

  // 3. Scrolling up while it writes: it leaves you there.
  await win.fill(box, "stream 24");
  await win.press(box, "Enter");
  await win.waitForTimeout(1800);
  await win.mouse.move(800, 400);
  await win.mouse.wheel(0, -700);
  await win.waitForTimeout(400);
  const top1 = await win.evaluate(() => document.querySelector(".detail .transcript").scrollTop);
  await win.waitForTimeout(2500);
  const top2 = await win.evaluate(() => document.querySelector(".detail .transcript").scrollTop);
  check("scrolled up while it writes, you stay where you are", Math.abs(top1 - top2) < 3 && (await gap()) > 300, `${Math.round(top1)} -> ${Math.round(top2)}, gap ${await gap()}`);
  await idle();
  await win.waitForTimeout(2000);
  const top3 = await win.evaluate(() => document.querySelector(".detail .transcript").scrollTop);
  check("...also once it has finished", Math.abs(top1 - top3) < 3, `${Math.round(top1)} -> ${Math.round(top3)}`);

  // 4. A new chat: your message is on screen from the moment you press Enter.
  await win.keyboard.press("ControlOrMeta+n");
  await win.waitForTimeout(600);
  await win.click(box);
  // Typing: how long a key takes to show.
  await win.evaluate(() => {
    window.__keys = [];
    document.querySelector('textarea[aria-label="Message"]').addEventListener("keydown", () => {
      const t = performance.now();
      requestAnimationFrame(() => setTimeout(() => window.__keys.push(performance.now() - t), 0));
    });
  });
  await win.keyboard.type("stream 8", { delay: 40 });
  const keys = (await win.evaluate(() => window.__keys)).sort((a, b) => a - b);
  check("typing keeps up", keys.at(-1) < 60, `slowest key ${Math.round(keys.at(-1))} ms`);
  await record();
  const at = await win.evaluate(() => performance.now());
  await win.press(box, "Enter");
  await win.waitForTimeout(900);
  await shot("new-chat-just-sent");
  await win.waitForFunction(() => document.querySelector(".detail")?.getAttribute("aria-label") !== "New chat", null, { timeout: 20_000 });
  await idle();
  await win.waitForTimeout(2500);
  f = await stop();
  const first = f.find((x) => x.you.includes("stream 8"));
  const missing = f.filter((x) => first && x.t > first.t && !x.you.includes("stream 8"));
  check("a new chat shows your message at once", !!first && first.t - at < 250, first ? `${Math.round(first.t - at)} ms` : "never");
  check("...and it stays while the chat starts", !!first && !missing.length, `${missing.length} frames without it`);
  check("...once", f.every((x) => x.you.filter((y) => y === "stream 8").length <= 1));
  s = streamed(f, f.at(-1).n);
  check("its reply never goes away or doubles", f.at(-1).n > 300 && s.lost === 0 && s.twice === 0, JSON.stringify(s));
  await shot("new-chat-done");
} catch (e) {
  check("the script ran to its end", false, e.stack);
  await shot("broke");
} finally {
  await app.close();
  fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
