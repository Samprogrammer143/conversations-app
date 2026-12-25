// A team's workspace, with two copies of the app as two people (Alex on Home PC, Maya on
// Studio PC): one stand-in for GitHub between them, a relay running here for whose turn it is,
// and a stand-in for Claude (helpers/fake-claude-sdk). Who you are, names on chats and messages,
// one person's chats, following, one reply at a time, a copy of your own, private chats,
// Settings > People and Share this workspace.
//   node test/e2e/team.e2e.mjs <scratch folder> [shots dir] [replies|private|settings]
// Three parts that don't depend on each other (all, one after the other, without the last word):
// run them at the same time, each with its own scratch folder. Needs `npm ci` in relay/.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
if (!process.argv[2] || !/e2e/i.test(path.basename(path.resolve(process.argv[2])))) {
  console.error('Usage: node test/e2e/team.e2e.mjs <scratch folder with "e2e" in its name> [shots dir]');
  process.exit(2);
}
const T = path.resolve(process.argv[2]);
const shots = process.argv[3] ? path.resolve(process.argv[3]) : null;
fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
fs.mkdirSync(T, { recursive: true });
if (shots) fs.mkdirSync(shots, { recursive: true });
let failed = 0;
let checked = Date.now();
const check = (name, ok, detail = "") => {
  const took = Date.now() - checked;
  checked = Date.now();
  console.log(`${ok ? "PASS" : "FAIL"}  ${took > 8000 ? `(${Math.round(took / 1000)} s) ` : ""}${name}${ok || !detail ? "" : `  (${String(detail).slice(0, 400)})`}`);
  if (!ok) failed++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 30_000, step = 250) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(step)) {
    const v = await Promise.resolve(fn()).catch(() => null);
    if (v) return v;
  }
  return null;
}
const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr || r.stdout}`);
  return r.stdout;
};

// ------------------------------------------------------------------ the two PCs

const tool = path.join(root, "..", "_sync", "sync.mjs");
const remote = path.join(T, "github.git");
sh("git", ["init", "-q", "--bare", "-b", "main", remote]);
{
  const seed = path.join(T, "seed");
  sh("git", ["clone", "-q", remote, seed]);
  fs.writeFileSync(path.join(seed, ".gitattributes"), "* -text\n");
  fs.cpSync(path.join(root, "..", "_sync"), path.join(seed, "_sync"), { recursive: true, filter: (p) => !p.includes("node_modules") });
  sh("git", ["add", "."], { cwd: seed });
  sh("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"], { cwd: seed });
  sh("git", ["push", "-q", "origin", "main"], { cwd: seed });
}
const half = process.argv[4] ?? "both";
const PORT = { private: 8798, settings: 8797 }[half] ?? 8799;
function pc(folder, machine) {
  const at = path.join(T, folder);
  const p = { machine, work: path.join(at, "web"), claude: path.join(at, ".claude"), sync: path.join(at, "sync"), data: path.join(at, "data") };
  for (const d of [p.work, p.claude, p.data]) fs.mkdirSync(d, { recursive: true });
  sh("git", ["init", "-q"], { cwd: p.work });
  sh("git", ["remote", "add", "origin", "https://github.com/alex-example/web"], { cwd: p.work });
  p.env = launchEnv({
    CLAUDE_CONFIG_DIR: p.claude,
    CLAUDE_SYNC_HOME: p.sync,
    CONVERSATIONS_DATA_DIR: p.data,
    CONVERSATIONS_ENGINE: tool,
    CODEX_HOME: path.join(at, ".codex"),
    CONVERSATIONS_LAUNCHER_DIR: path.join(at, "bin"),
    CONVERSATIONS_TEST_NO_RELAUNCH: "1",
    CONVERSATIONS_SDK_DIR: path.join(root, "test", "helpers", "fake-claude-sdk"),
    CONVERSATIONS_RELAY_URL: `ws://127.0.0.1:${PORT}`,
    CONVERSATIONS_PHONE_LINK_DELAY_MS: "1000",
  });
  p.engine = (...args) => {
    const r = spawnSync(process.execPath, [tool, ...args], { encoding: "utf8", windowsHide: true, env: { ...p.env, CLAUDE_SYNC_DISABLE: "" } });
    try {
      return JSON.parse(r.stdout.trim().split("\n").pop());
    } catch {
      return { ok: r.status === 0, err: r.stderr };
    }
  };
  p.engine("setup", "--remote", remote, "--machine", machine);
  fs.writeFileSync(path.join(p.data, "settings.json"), JSON.stringify({ welcomed: true, syncAutomatically: true, startAtLogin: false, termsAcceptedAt: new Date().toISOString(), checkWhileOpenSeconds: 5 }));
  return p;
}
const A = pc("alex", "Home PC");
const B = pc("maya", "Studio PC");
/** A chat already on a PC and uploaded, in its `web` folder. */
function chat(p, title, prompt, reply, minutesAgo) {
  const id = randomUUID();
  const dir = path.join(p.claude, "projects", path.resolve(p.work).replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  const at = (s) => new Date(Date.now() - minutesAgo * 60_000 + s * 1000).toISOString();
  const [u, a] = [randomUUID(), randomUUID()];
  const rows = [
    { type: "user", uuid: u, parentUuid: null, sessionId: id, cwd: p.work, timestamp: at(0), entrypoint: "cli", promptSource: "typed", message: { role: "user", content: prompt } },
    { type: "assistant", uuid: a, parentUuid: u, sessionId: id, cwd: p.work, timestamp: at(20), entrypoint: "cli", message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: reply }] } },
    { type: "custom-title", customTitle: title, sessionId: id },
  ];
  const file = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  // (Written long ago: a fresh one would look open in a terminal.)
  fs.utimesSync(file, new Date(at(20)), new Date(at(20)));
  const r = p.engine("push", "--session", id, "--cwd", p.work, "--json");
  if (r?.ok === false) throw new Error(`push: ${JSON.stringify(r)}`);
  return id;
}
const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64");
A.engine("team", "--json", "--data", b64({ team: true, name: "Alex" }));
const checkout = chat(A, "Checkout redesign", "The checkout takes four steps. Get it down to two, and keep the address check.", "It's two steps now, and the address check still passes its tests.", 50);
const priceList = chat(A, "Price list layout", "The price list runs off the side on phones. Can you make the columns fit?", "The columns line up on phones and on the desktop.", 40);
const notes = chat(B, "Release notes", "Draft the release notes from this week's merges.", "The draft is ready to read.", 30);

// ------------------------------------------------------------------ the relay, and the two apps

const relayDir = path.join(root, "..", "relay");
const relay = spawn(process.execPath, [path.join(relayDir, "node_modules", "wrangler", "bin", "wrangler.js"), "dev", "--port", String(PORT), "--persist-to", path.join(T, "relay")], { cwd: relayDir, stdio: "ignore", windowsHide: true, env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
const relayStop = () => (process.platform === "win32" ? spawnSync("taskkill", ["/pid", String(relay.pid), "/t", "/f"], { windowsHide: true }) : relay.kill());
await until(() => fetch(`http://127.0.0.1:${PORT}/`).then(() => true), 40_000);

const apps = [];
async function open(p) {
  const app = await electron.launch({ args: [root], cwd: root, env: p.env, colorScheme: "light", timeout: 60_000 });
  apps.push(app);
  const win = await app.firstWindow();
  win.on("pageerror", (e) => check(`no error in ${p.machine}'s window`, false, e.message));
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setContentSize(1440, 900);
    w.showInactive();
  });
  // (A question in a window of its own would wait for ever: said, and answered with Cancel.)
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async (...a) => {
      const o = a[a.length - 1];
      console.log(`ASKED ${o.message} ${o.detail ?? ""}`);
      return { response: o.cancelId ?? 0, checkboxChecked: false };
    };
  });
  app.process().stdout.on("data", (d) => /ASKED/.test(d) && check(`nothing asked in ${p.machine}'s app`, false, String(d)));
  await win.waitForSelector(".row", { timeout: 40_000 });
  const own = {
    app,
    win,
    shot: async (name) => shots && (await win.waitForTimeout(350), await win.screenshot({ path: path.join(shots, `${name}.png`) })),
    // (Never for ever: a question the app asks in a window of its own would stop the test.)
    call: (fn, ...args) =>
      Promise.race([
        win.evaluate(([fn, args]) => fn.split(".").reduce((o, k) => o[k], window.conversations)(...args), [fn, args]),
        wait(60_000).then(() => Promise.reject(new Error(`${fn} didn't answer in a minute`))),
      ]),
    has: (selector, text) => win.evaluate(([s, t]) => [...document.querySelectorAll(s)].some((e) => (e.textContent ?? "").includes(t)), [selector, text]),
    text: (selector) => win.evaluate((s) => document.querySelector(s)?.textContent ?? "", selector),
    pick: async (id) => {
      await until(() => win.evaluate((id) => !!document.querySelector(`.row[data-id="${id}"]`), id), 30_000);
      await win.click(`.row[data-id="${id}"]`);
      await win.waitForTimeout(500);
    },
    row: (id) => win.evaluate((id) => document.querySelector(`.row[data-id="${id}"]`)?.innerText ?? null, id),
    dot: (id) => win.evaluate((id) => !!document.querySelector(`.row[data-id="${id}"] .unread`), id),
    settings: async () => app.windows().find((w) => w.url().includes("settings")) ?? null,
  };
  return own;
}

try {
  const [alex, maya] = await Promise.all([open(A), open(B)]);

  // Who are you: asked once on a PC that hasn't said (T2).
  await maya.win.waitForSelector('.sheet [name], .sheet input[type="text"]', { timeout: 20_000 });
  check("a PC that hasn't said is asked who uses it", await maya.has(".sheet h1", "Who are you in"), await maya.text(".sheet h1"));
  check("the people there can be picked, with their PCs", await maya.has(".sheet .check-row", "AlexHome PC"));
  check("Alex, who has a name, isn't asked", !(await alex.has(".sheet h1", "Who are you")));
  if (half === "replies" || half === "both") {
  await maya.win.fill('.sheet input[type="text"]', "alex");
  await maya.win.click(".sheet .btn-primary");
  check("a name that's there is refused", !!(await until(() => maya.text(".sheet .ws-error"), 30_000)));
  }
  await maya.win.fill('.sheet input[type="text"]', "Maya");
  await maya.shot("T2-who-are-you");
  await maya.win.click(".sheet .btn-primary");
  check("saying who you are closes it", !!(await until(async () => !(await maya.has(".sheet h1", "Who are you")), 40_000)));
  await alex.call("sync.now");
  const listed = (w) => until(() => w.win.evaluate(() => {
    const names = [...document.querySelectorAll(".sb-item:has(.avatar) .sb-label")].map((e) => e.textContent);
    return names.length === 2 && names.join(",");
  }), 60_000);
  check("both see the people, themselves first", (await listed(alex)) === "Alex (you),Maya" && (await listed(maya)) === "Maya (you),Alex", `${await listed(alex)} / ${await listed(maya)}`);

  const chatOpts = { model: "opus", permissionMode: "default" };
  if (half === "replies" || half === "both") {
  // Whose chat, whose message.
  check("rows say who started a chat", /You/.test((await alex.row(checkout)) ?? "") && /Alex/.test((await maya.row(checkout)) ?? "") && /You/.test((await maya.row(notes)) ?? ""), `${await alex.row(checkout)} | ${await maya.row(checkout)}`);
  await maya.pick(checkout);
  check("the chat's header says who started it", await maya.has(".detail-title .t2", "Started by Alex"), await maya.text(".detail-title .t2"));
  check("messages say who sent them", !!(await until(() => maya.has(".sent-by .name", "Alex"), 10_000)));
  check("someone else's chat says so, before you reply (T8)", !!(await until(() => maya.has(".people-notice .title", "You’re in Alex’s chat"), 10_000)), await maya.text(".composer-wrap"));
  check("…and so does the message box", (await maya.win.getAttribute('textarea[aria-label="Message"]', "placeholder")) === "Reply in Alex’s chat…");
  await maya.shot("T8-someone-elses-chat");
  if (shots) {
    await maya.win.emulateMedia({ colorScheme: "dark" });
    await maya.shot("dark-T8");
    await maya.win.emulateMedia({ colorScheme: "light" });
    const size = (w, h) => maya.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
    await size(860, 640);
    await maya.shot("narrow-T8");
    await size(1440, 900);
  }
  check("your own chat has no Follow", !(await (await alex.pick(checkout), alex.has(".detail-toolbar", "Follow"))));

  // One person's chats (T4).
  await maya.win.click('.sb-item:has(.avatar):has-text("Alex")');
  await until(async () => (await maya.text(".list-title .t1")) === "Alex", 5000);
  check("clicking a person lists only their chats", (await maya.text(".list-title .t2")) === "2 conversations" && !(await maya.row(notes)) && !!(await maya.row(priceList)), await maya.text(".list-title"));
  await maya.shot("T4-one-persons-chats");
  await maya.win.click('.sb-item:has-text("All Conversations")');
  await maya.pick(notes);

  // Alex replies for a while: Maya sees it and can't send (T9).
  await maya.pick(checkout);
  await until(() => alex.call("workspace.team").then((t) => t.active), 10_000);
  await wait(3000);
  const s1 = await alex.call("chat.send", checkout, "slow", chatOpts);
  check("Alex carries on with it", s1.ok, s1.err);
  check("Maya sees Alex replying (T9)", !!(await until(() => maya.has(".people-notice .title", "Alex is replying on Home PC"), 20_000)), await maya.text(".composer-wrap"));
  await maya.win.fill('textarea[aria-label="Message"]', "Use the new button copy on both steps.");
  check("Send is off, and what she types stays", (await maya.win.isDisabled(".composer .send")) && (await maya.win.inputValue('textarea[aria-label="Message"]')).startsWith("Use the new"));
  const refused = await maya.call("chat.send", checkout, "anyway", chatOpts);
  check("a message sent anyway is refused", !refused.ok && /Alex is replying on Home PC/.test(refused.err ?? ""), JSON.stringify(refused));
  await maya.shot("T9-someone-is-replying");

  // Meanwhile, a copy of her own.
  await maya.win.click('.people-notice button:has-text("Work on a copy")');
  const copied = await until(async () => (await maya.text(".detail-title .t1")).includes("(copy)"), 30_000);
  check("Work on a copy opens a copy", !!copied, await maya.text(".detail-title"));
  check("…with what she was typing", (await maya.win.inputValue('textarea[aria-label="Message"]')).startsWith("Use the new"));
  check("…which is hers, and still says Alex wrote the first message", !!(await until(async () => (await maya.has(".sent-by .name", "Alex")) && !(await maya.has(".detail-title .t2", "Started by Alex")), 15_000)), await maya.text(".detail-title .t2"));
  await maya.win.fill('textarea[aria-label="Message"]', "");

  // Alex is done: Maya's turn, with Alex's part in it.
  await maya.pick(checkout);
  await alex.call("chat.stop", checkout);
  await maya.win.fill('textarea[aria-label="Message"]', "Use the new button copy on both steps.");
  const free = () => maya.call("list.detail", checkout).then((d) => d.turn?.state !== "theirs");
  check("when the reply ends, she can send", !!(await until(async () => (await free()) && !(await maya.win.isDisabled(".composer .send")), 60_000)), await maya.text(".composer-wrap"));
  const t0 = Date.now();
  await maya.win.press('textarea[aria-label="Message"]', "Enter");
  const saw = [];
  const watch = setInterval(() => void maya.text(".toasts").then((t) => t && saw.at(-1) !== t && saw.push(t), () => {}), 500);
  const came = await until(() => maya.has(".claude", "echo: Use the new button copy"), 20_000);
  clearInterval(watch);
  if (!came) await maya.shot("no-reply");
  check("her reply comes", !!came, saw.join(" | "));
  check("…after what Alex added", await maya.has(".you .bubble", "slow"), await maya.text(".column"));
  console.log(`      (${Date.now() - t0} ms)`);
  const both = await until(() => alex.has(".sent-by .name", "Maya"), 60_000);
  check("Alex gets it, with her name on it", !!both, await alex.text(".column"));
  await alex.shot("T3-chat-with-two-people");
  await alex.pick(priceList);

  // Both at the same moment: one goes, the other is told.
  await until(async () => !(await maya.has(".people-notice .title", "replying")), 60_000);
  await wait(4000);
  const race = await Promise.all([alex.call("chat.send", checkout, "slow", chatOpts), maya.call("chat.send", checkout, "slow", chatOpts)]);
  check("two sends at the same moment: exactly one goes", race.filter((r) => r.ok).length === 1, JSON.stringify(race));
  await Promise.all([alex.call("chat.stop", checkout), maya.call("chat.stop", checkout)]);

  await until(() => maya.call("list.detail", checkout).then((d) => !d.turn), 60_000);
  }
  if (half === "replies") throw "half";
  if (half !== "settings") {

  // Dots: your own chats and those you follow.
  await maya.pick(notes);
  check("someone else's chat has no dot", !(await maya.dot(priceList)));
  await maya.pick(priceList);
  await maya.win.click('.detail-toolbar button:has-text("Follow")');
  check("Follow turns into Following", !!(await until(() => maya.has(".detail-toolbar", "Following"), 10_000)));
  await maya.pick(notes);
  const s2 = await alex.call("chat.send", priceList, "Add the winter prices.", chatOpts);
  check("Alex writes in the chat she follows", s2.ok, s2.err);
  check("a chat she follows gets a dot", !!(await until(() => maya.dot(priceList), 60_000)));
  check("Alex, who wrote it, has none", !(await alex.dot(priceList)));
  await maya.shot("T3-followed-dot");

  // Private (T5 to T7).
  await until(() => alex.call("chat.status", priceList).then((s) => !s || s.state === "idle"), 20_000);
  await until(() => maya.has(".row", "echo: Add the winter prices"), 60_000);
  await alex.pick(priceList);
  await alex.win.click(`.row[data-id="${priceList}"]`, { button: "right" });
  await alex.shot("T5-menu");
  check("the menu says who a delete is for", await alex.has(".menu-item", "Delete for everyone"));
  await alex.win.click('.menu-item:has-text("Keep private on this PC")');
  check("an uploaded chat: others may have it already (T7)", !!(await until(() => alex.has(".s-dialog h2", "Others may already have this chat"), 30_000)) && (await alex.has(".s-dialog", "Maya may have a copy")), await alex.text(".s-dialog"));
  await alex.shot("T7-others-may-have-it");
  await alex.win.click('.s-dialog button:has-text("Make private")');
  check("it says it's only here (T6)", !!(await until(() => alex.has(".people-notice .title", "Private: only on this PC"), 60_000)));
  await alex.shot("T6-private");
  check("it leaves the other person's list", !!(await until(async () => !(await maya.row(priceList)), 90_000)));
  const secret = await alex.call("chat.send", priceList, "The supplier's price is a secret-plum.", chatOpts);
  await until(() => alex.has(".claude", "echo: The supplier"), 20_000);
  await alex.call("sync.now");
  await wait(6000);
  check("what's written after stays here", secret.ok && !sh("git", ["log", "--all", "--format=%h", "-Ssecret-plum"], { cwd: remote }).trim());
  await maya.win.click(`.row[data-id="${checkout}"]`, { button: "right" });
  check("someone else's chat can't be made private", !(await maya.has(".menu-item", "Keep private")));
  await maya.win.keyboard.press("Escape");
  await alex.win.click('.people-notice button:has-text("Share it")');
  await alex.shot("share-it");
  await alex.win.click('.s-dialog button:has-text("Share it")');
  check("shared again, she has it back", !!(await until(() => maya.row(priceList), 90_000)));

  }
  if (half === "private") throw "half";

  // Settings > People (T11), Share this workspace (T12).
  await alex.win.click('.sb-header button[aria-label="Add someone"]');
  const set = await until(async () => alex.app.windows().find((w) => w !== alex.win && /settings/i.test(w.url())), 15_000);
  await set.waitForSelector(".share-page");
  await set.waitForTimeout(600);
  if (shots) await set.screenshot({ path: path.join(shots, "T12-share.png") });
  check("the + beside People opens Share this workspace", (await set.textContent(".s-head")).includes("Share this workspace"));
  await set.click('button[aria-label="Back to People"]');
  await set.waitForSelector(".s-row:has-text('Your name')");
  await set.waitForTimeout(400);
  if (shots) await set.screenshot({ path: path.join(shots, "T11-people.png") });
  const page = await set.evaluate(() => document.querySelector(".s-body").innerText);
  check("Settings lists the people with their PCs", /People · 2/.test(page) && /Alex \(you\)/.test(page) && /Studio PC/.test(page), page);
  await set.click('.s-row:has-text("Your name")');
  await set.fill('input[aria-label="Your name"]', "Alexandra");
  await set.click('button:has-text("Save")');
  check("renaming reaches the other PC", !!(await until(() => maya.has(".sb-item .sb-label", "Alexandra"), 90_000)));

  // Nobody to ask: the relay is gone (T10).
  await maya.pick(checkout);
  relayStop();
  check("without the link, it says nobody can tell (T10)", !!(await until(() => maya.has(".people-notice .title", "Can’t check if anyone else is replying"), 90_000)), await maya.text(".composer-wrap"));
  await maya.shot("T10-cant-check");
  const s3 = await maya.call("chat.send", checkout, "Still works", chatOpts);
  check("…and sending still works", s3.ok, s3.err);

  // Off again: no names anywhere.
  await set.click('button[role="switch"][aria-label="Team workspace"]');
  await set.click('.s-dialog button:has-text("Turn off")');
  check("turned off, no people show", !!(await until(async () => !(await alex.win.evaluate(() => !!document.querySelector(".avatar"))), 40_000)));
} catch (e) {
  if (e !== "half") check("the test ran to its end", false, e.stack);
  let i = 0;
  if (shots && e !== "half") for (const a of apps) for (const w of a.windows()) await w.screenshot({ path: path.join(shots, `stopped-${i++}.png`) }).catch(() => {});
} finally {
  relayStop();
  for (const a of apps) await a.close().catch(() => {});
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
