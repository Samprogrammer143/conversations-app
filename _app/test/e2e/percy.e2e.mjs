// Percy, the assistant, in the real app: his row, his chat, asking you in words, waiting chats, what he knows,
// what he keeps an eye on, log and settings, and what the taskbar pigeon shows of it. The clock, the model, the plans, the chats
// and the connected apps are all made up here; the sync is the sandbox's own. No real turn runs.
//   node test/e2e/percy.e2e.mjs <scratch folder> [shots dir]
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv, sandboxEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const scratch = path.resolve(args[0]);
const out = path.resolve(args[1] ?? path.join(root, "test-results"));
fs.mkdirSync(scratch, { recursive: true });
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail !== "" ? `  (${typeof detail === "string" ? detail : JSON.stringify(detail)})` : ""}`);
  if (!ok) failed++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => {
  const t0 = Date.now();
  for (;;) {
    const v = await Promise.resolve(fn()).catch(() => null);
    if (v || Date.now() - t0 > ms) return v;
    await sleep(60);
  }
};
const dir = path.join(sandboxEnv.CONVERSATIONS_DATA_DIR, "percy");
const shared = path.join(sandboxEnv.CLAUDE_SYNC_HOME, "repo", "_shared", "percy");
const phoneFile = path.join(sandboxEnv.CONVERSATIONS_DATA_DIR, "percy-phone.json");
const clean = () => [dir, shared, phoneFile].forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
clean();
const windowsFile = path.join(scratch, "windows-state.txt");
fs.writeFileSync(windowsFile, "5 0 1");

// A made-up Telegram: one bot, whoever presses Start in it, and what is sent there.
const TOKEN = "123456789:AAFakeFakeFakeFakeFakeFakeFakeFakeFak";
const tg = { starts: [], sent: [], n: 0 };
const telegram = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    const say = (status, o) => (res.writeHead(status, { "content-type": "application/json" }), res.end(JSON.stringify(o)));
    const [, token, method] = /^\/bot([^/]+)\/(\w+)$/.exec(req.url) ?? [];
    if (token !== TOKEN) return say(401, { ok: false, description: "Unauthorized" });
    if (method === "getMe") return say(200, { ok: true, result: { id: 1, is_bot: true, username: "tea_bot" } });
    if (method === "sendMessage") return tg.sent.push(JSON.parse(body)), say(200, { ok: true, result: {} });
    const from = tg.starts.shift();
    setTimeout(() => say(200, { ok: true, result: from ? [{ update_id: ++tg.n, message: { date: Math.floor(Date.now() / 1000), text: "/start", chat: { id: from.id, type: "private" }, from } }] : [] }), 150);
  });
});
await new Promise((r) => telegram.listen(0, "127.0.0.1", r));

const start = async () => {
  const app = await electron.launch({ args: [root], cwd: root, env: launchEnv({ CONVERSATIONS_TEST_PERCY: "1", PIGEON_TEST_WINDOWS_STATE: windowsFile, CONVERSATIONS_TEST_TELEGRAM: `http://127.0.0.1:${telegram.address().port}` }), colorScheme: "light", timeout: 60_000 });
  await app.firstWindow();
  // (The pigeon's own window can come first.)
  const win = await until(() => app.windows().find((w) => /index\.html/.test(w.url()) && !w.url().includes("/pet/")), 20_000);
  win.setDefaultTimeout(8000);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes("/pet/") && w.getBounds().width > 600).setContentSize(1280, 820));
  await until(() => app.evaluate(() => !!globalThis.percyTest?.service()));
  const ids = await until(() => win.evaluate(async () => (await window.conversations.list.conversations({ scope: { kind: "all" }, filter: "all" })).rows.slice(0, 4).map((r) => r.id)));
  // Everything of the app he uses, made up; the chats have real ids, so a click opens something.
  await app.evaluate((_, ids) => {
    const t = globalThis.percyTest;
    const now = () => Date.now() + t.ahead;
    const names = ["Fix the login bug", "Checkout page", "Write the release notes", "Move the site to the new host"];
    const f = (globalThis.fake = { sent: [], notices: [], agains: [], signIns: [], calls: [], live: [], think: null, mind: null, left: { Anthropic: 80, OpenAI: 60 }, resets: now() + 90 * 60_000, sendOk: true, idle: 0 });
    f.chats = ids.map((id, i) => ({ id, title: names[i], project: "Shop", cwd: "C:/shop", model: i === 1 ? "gpt-6-sol" : "opus", mode: "default", pinned: false, archived: false, tags: [], lastAt: now() - i * 3600_000, lastUserAt: now() - i * 3600_000 - 600_000, here: true, busy: false, size: 10 }));
    const info = (id) => f.chats.find((c) => c.id === id) ?? null;
    const usage = (left) => ({ at: now(), plan: null, meters: [{ key: "session", label: "Current session", percent: 100 - left, resetsAt: new Date(f.resets).toISOString() }] });
    t.ports.chats = {
      live: () => f.live.map((c) => ({ company: "Anthropic", cwd: "C:/shop", error: null, needs: null, doing: null, agents: 0, startedAt: now() - 60_000, changedAt: now(), items: [], title: info(c.id).title, ...c })),
      looking: () => false,
      info,
      recent: (n) => f.chats.slice(0, n),
      search: () => f.chats.slice(0, 1),
      text: () => ({ all: "user: The login page loops.\nagent: Fixed the redirect.", yours: "The login page loops." }),
      projects: () => [{ id: "folder:shop", label: "Shop" }],
      tags: () => [{ id: "t1", name: "Bugs" }],
      models: async () => [
        { value: "opus", label: "Opus 5.6", hint: "", current: false, company: "Anthropic" },
        { value: "haiku", label: "Haiku 5.5", hint: "", current: false, company: "Anthropic" },
        { value: "gpt-6-sol", label: "GPT-6 Sol", hint: "", current: false, company: "OpenAI" },
      ],
      usualModel: () => "opus",
      cutOff: () => "",
      send: async (a) => {
        f.sent.push(a);
        if (!f.sendOk) return { ok: false, err: "It didn’t start" };
        f.live = f.live.filter((c) => c.id !== a.id).concat({ id: a.id, state: "thinking" });
        return { ok: true };
      },
      start: async (a) => (f.sent.push(a), { ok: true, chat: ids[3] }),
      close: async () => {},
      stop: async () => {},
      edit: async (id, field, value) => (Object.assign(info(id), { [field]: value }), { ok: true }),
      mayMove: () => true,
      mayResume: () => true,
    };
    t.ports.plans = {
      read: async () => [
        { company: "Anthropic", usage: usage(f.left.Anthropic), name: "max", signedIn: true },
        { company: "OpenAI", usage: usage(f.left.OpenAI), name: "free", signedIn: true },
        { company: "Google", usage: null, name: null, signedIn: false },
      ],
    };
    // What he says by himself: everything he noticed, a paragraph each, naming the chat it is about.
    f.shown = (a) => [...a.prompt.matchAll(/^- \[(n\d+)\] .+? ago(?:, (chat:[0-9a-f-]{36}))?(?:, [^:\n]+)?: (.*)$/gm)].map(([, id, chat, text]) => ({ id, chat, text }));
    f.decide = (a, how, more) => ({ text: JSON.stringify({ say: null, ring: false, items: Object.fromEntries(f.shown(a).map((n) => [n.id, how])), why: "Because.", again: null, learned: null, ...more }), tokens: 800 });
    // The check: what it was shown, and what it answers.
    f.checked = [];
    f.verdict = "ask";
    // (Whether it finds that you asked for it yourself in his chat.)
    f.asked = false;
    f.check = async (a) => (f.checked.push(a.prompt), { text: JSON.stringify({ verdict: f.verdict, asked: f.asked, why: "Anna reads it." }), tokens: 300 });
    // A look: what he finds, by what he looks at.
    f.finds = {};
    f.look = async (a) => ({ text: JSON.stringify({ note: null, every: null, stop: null, ...(Object.entries(f.finds).find(([what]) => a.prompt.includes(what))?.[1] ?? { found: "All in order." }) }), tokens: 700 });
    f.echo = (a) => f.decide(a, "said", { say: f.shown(a).map((n) => (n.chat ? `Look at ${n.chat}: ${n.text}` : n.text)).join("\n\n") || null, ring: true });
    t.ports.brain = { think: async (a) => (a.system.includes("You are the check between") ? f.check(a) : a.system.includes("looking over what you have noticed") ? (f.mind ?? f.echo)(a) : a.system.includes("you use it to step back") ? (f.step ? f.step(a) : { text: "Nothing to change.", tokens: 900 }) : a.system.includes("has come round again") ? f.look(a) : f.think ? f.think(a) : { text: "Fine.", tokens: 1200 }) };
    t.ports.apps = {
      list: async () => [
        { name: "Gmail", from: "account", state: "on" },
        { name: "Google Calendar", from: "account", state: f.signedIn ? "on" : "sign-in" },
        { name: "Figma", from: "server", state: "on" },
        { name: "Google Ads", from: "server", state: f.reached ? "on" : "unavailable", why: "connect ECONNREFUSED" },
      ],
      again: async (name) => (f.agains.push(name), name === "Google Ads" ? (f.reached = true) : (f.signedIn = true), t.ports.apps.list()),
      signIn: async (name) => (f.signIns.push(name), "ftp://not-a-page"),
      tools: async () => [
        { name: "search_threads", description: "Search", inputSchema: {}, reads: true },
        { name: "send_message", description: "Send", inputSchema: {}, reads: false },
      ],
      call: async (app, tool, input) => (f.calls.push({ app, tool, input }), { text: "Sent.", isError: false }),
    };
    t.ports.notify = (title, body, message) => void f.notices.push({ title, body, message });
    // (Whatever window is in front on the PC the test runs on.)
    t.ports.windowInUse = () => true;
    t.ports.touchedAt = () => now() - f.idle;
  }, ids);
  return { app, win, ids };
};
const beat = (app) => app.evaluate(async () => {
  const s = globalThis.percyTest.service();
  await s.core.tick();
  await new Promise((r) => setTimeout(r, 250));
});
const ahead = (app, ms) => app.evaluate((_, ms) => void (globalThis.percyTest.ahead += ms), ms);
const fake = (app) => app.evaluate(() => ({ sent: globalThis.fake.sent, notices: globalThis.fake.notices, calls: globalThis.fake.calls }));
const menu = async (win, item) => {
  await win.getByRole("button", { name: "Percy: more" }).click();
  await win.getByRole("menuitem", { name: item, exact: true }).click();
};
/** The Settings window, at one of its pages. */
const settingsAt = async (app, win, page) => {
  const is = (w) => !w.isClosed() && w.evaluate(() => document.body.dataset.window === "settings").catch(() => false);
  const find = async () => { for (const w of app.windows()) if (await is(w)) return w; };
  await win.evaluate((p) => window.conversations.app.showSettings(p), page);
  const st = await until(find, 15_000);
  st.setDefaultTimeout(8000);
  await (await app.browserWindow(st)).evaluate((b) => b.setContentSize(860, 900));
  return st;
};
const shutSettings = async (app, st) => (await app.browserWindow(st)).evaluate((b) => b.close());
const pickIn = async (w, label, to) => {
  await w.getByRole("button", { name: label }).or(w.getByRole("combobox", { name: label })).first().click();
  await w.getByRole("option", { name: to, exact: true }).or(w.getByRole("menuitemradio", { name: to, exact: true })).first().click();
};
const back = (win) => win.getByRole("button", { name: /^Back/ }).click();
const state = (win) => win.evaluate(() => window.conversations.percy.state());
const shot = (win, name) => win.screenshot({ path: path.join(out, `percy-${name}.png`) });
const petPage = (app) => app.windows().find((w) => !w.isClosed() && w.url().endsWith("/pet/index.html"));
const petShot = async (app, name) => petPage(app)?.screenshot({ path: path.join(out, `percy-pet-${name}.png`), omitBackground: true }).catch(() => {});

let { app, win, ids } = await start();
try {
  const row = win.locator(".percy-item");
  await row.waitFor();
  check("one row at the top of the sidebar, above Library", await win.evaluate(() => {
    const all = [...document.querySelector(".sb-content").children];
    return all.findIndex((x) => x.classList.contains("percy-item")) < all.findIndex((x) => x.textContent === "Library") && document.querySelectorAll(".percy-item").length === 1;
  }));
  check("off until you turn him on: no dot, no messages", !(await state(win)).settings.on && !(await row.locator(".unread").count()));
  await beat(app);
  check("off, he does nothing", (await state(win)).messages.length === 0 && !fs.existsSync(path.join(shared, "me")));
  await row.click();
  await win.getByRole("button", { name: "Turn on Percy" }).waitFor();
  await sleep(400);
  await shot(win, "off");
  await win.getByRole("button", { name: "Turn on Percy" }).click();
  await win.getByRole("textbox", { name: "Message Percy" }).waitFor();
  check("on: he says hello himself", !!(await until(async () => { const m = (await state(win)).messages; return m.length === 1 && m[0].kind === "said"; })), (await state(win)).messages);
  await beat(app);
  check("this PC is on watch (the lease is in the sync)", !!(await until(async () => (await state(win)).watch.here, 20_000)), (await state(win)).watch);

  // A question, answered with a link to a chat; then something that needs a yes.
  await app.evaluate((_, ids) => {
    const wait = new Promise((r) => (globalThis.fake.goOn = r));
    globalThis.fake.think = async () => (await wait, { text: `Found it. That was chat:${ids[0]}, on Tuesday.\n\nThe redirect after signing in pointed at the old page.\n\nWant me to open it?`, tokens: 5200 });
  }, ids);
  const box = win.getByRole("textbox", { name: "Message Percy" });
  await box.fill("Which chat did we fix the login bug in?");
  await box.press("Enter");
  const dots = win.locator(".percy-busy");
  await dots.waitFor();
  const alone = await dots.evaluate((x) => {
    const [bubble, word] = [...x.children].map((c) => c.getBoundingClientRect());
    return { bubble: [bubble.width, bubble.height], word: word.width, row: x.getBoundingClientRect().height, says: x.textContent };
  });
  check("while he thinks: only the dots, with a word for screen readers", alone.says === "Thinking" && alone.word <= 1 && alone.bubble[0] < 70 && alone.row === alone.bubble[1], alone);
  await shot(win, "thinking");
  await app.evaluate(() => globalThis.fake.goOn());
  const link = win.locator('.percy-said a[href^="chat:"]');
  await link.waitFor();
  check("his answer names the chat and links it", (await link.textContent()) === "Fix the login bug");
  const said = win.locator(".percy-msg").last().locator(".percy-bubble:not(.percy-typing)");
  const first = await said.count();
  await shot(win, "typing");
  check("he sends it in bubbles, one after another", first < 3 && !!(await until(async () => (await said.count()) === 3 && !(await win.locator(".percy-typing").count()))), first);
  check("and you see the last of them", await said.last().evaluate((x) => x.getBoundingClientRect().bottom < document.querySelector(".composer-wrap").getBoundingClientRect().top));

  // Reactions: yours on a bubble of his, from the smile beside it; his on what you wrote.
  const rects = (l) => l.evaluate((x) => { const r = x.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; });
  const reacted = async () => Object.values((await state(win)).reactions).flat().map((r) => `${r.by} ${r.n} ${r.emoji}`).sort().join();
  const smile = (i) => said.nth(i).getByRole("button", { name: "React", exact: true });
  const opacity = (l) => l.evaluate((x) => getComputedStyle(x).opacity);
  await win.mouse.move(5, 5);
  check("no smile while you are on none of his bubbles", (await opacity(smile(1))) === "0");
  await said.nth(1).hover();
  check("on one, only that one has it, beside it", (await opacity(smile(1))) === "1" && (await opacity(smile(0))) === "0" && (await rects(smile(1))).left >= (await rects(said.nth(1))).right + 7);
  await smile(1).hover();
  check("and it stays while you go to it", (await opacity(smile(1))) === "1");
  await smile(1).click();
  const choices = win.locator(".percy-choices");
  await choices.waitFor();
  await sleep(250);
  const [six, on, column] = [await rects(choices), await rects(said.nth(1)), await rects(win.locator(".percy-column"))];
  check("six to choose from, over the bubble and inside the chat", (await choices.locator("button").count()) === 6 && six.bottom <= on.top && six.height === 42 && six.left >= column.left && six.right <= column.right + 4, { six, on, column });
  await shot(win, "react-picking");
  await win.keyboard.press("Escape");
  check("Escape closes them", !(await choices.count()));
  await smile(1).click();
  await choices.getByRole("button", { name: "Heart" }).click();
  const badge = win.locator(".percy-said .percy-rx");
  await badge.waitFor();
  await sleep(300);
  const [b1, next, words] = [await rects(badge), await rects(said.nth(2)), await rects(said.nth(1).locator(".prose"))];
  check("your heart is on it, clear of its words and of the next bubble", (await reacted()) === "you 1 ❤️" && !(await choices.count()) && b1.top >= words.bottom - 1 && b1.bottom <= next.top && b1.right < on.right, { b1, next, words });
  await smile(2).click();
  await choices.getByRole("button", { name: "Party" }).click();
  await until(async () => (await badge.count()) === 2);
  await sleep(300);
  const time = await rects(win.locator(".percy-msg").last().locator(".percy-meta"));
  const b2 = await rects(badge.last());
  check("on his last one it doesn't cover the time", b2.left > time.right || b2.bottom <= time.top, { b2, time });
  await win.mouse.move(5, 5);
  await shot(win, "reactions");
  await badge.first().click();
  check("a press on it: the one that is on it is marked", (await choices.locator('[aria-pressed="true"]').getAttribute("aria-label")) === "Heart");
  await choices.getByRole("button", { name: "Thumbs up" }).click();
  await until(async () => (await reacted()).includes("you 1 👍"));
  check("changed, not added", (await reacted()) === "you 1 👍,you 2 🎉", await reacted());
  await badge.first().click();
  await choices.getByRole("button", { name: "Thumbs up" }).click();
  check("the same one again takes it off", !!(await until(async () => (await reacted()) === "you 2 🎉" && (await badge.count()) === 1)), await reacted());
  await smile(2).focus();
  await win.keyboard.press("ArrowUp");
  check("with the keyboard: the arrows go from bubble to bubble", (await smile(1).evaluate((x) => x === document.activeElement)) && (await opacity(smile(1))) === "1" && (await win.locator('.percy-smile[tabindex="0"]').count()) === 1);
  await win.keyboard.press("Enter");
  await win.keyboard.press("ArrowRight");
  await win.keyboard.press("Enter");
  check("and choose one", !!(await until(async () => (await reacted()) === "you 1 ❤️,you 2 🎉")), await reacted());
  await app.evaluate(() => {
    globalThis.fake.think = async (a) => (await a.tools.call("react", { emoji: "👍", says_it_all: true }), { text: "You're welcome.", tokens: 900 });
  });
  const many = (await state(win)).messages.length;
  await box.fill("Perfect, thanks!");
  await box.press("Enter");
  const his = win.locator(".you .percy-rx");
  await his.waitFor();
  await until(async () => !(await win.locator(".percy-busy").count()));
  await sleep(400);
  check("he reacts instead of writing: on your message, and no bubble of his", (await his.getAttribute("aria-label")) === "Percy reacted: Thumbs up" && (await state(win)).messages.length === many + 1);
  await win.mouse.move(5, 5);
  await shot(win, "his-reaction");
  await win.emulateMedia({ colorScheme: "dark" });
  await sleep(300);
  await shot(win, "reactions-dark");
  await win.locator(".percy-smile").last().click();
  await sleep(250);
  await shot(win, "react-picking-dark");
  await win.keyboard.press("Escape");
  await win.emulateMedia({ colorScheme: "light" });

  await app.evaluate(() => {
    globalThis.fake.think = async (a) => {
      await a.tools.call("read_app", { app: "Gmail", tool: "search_threads", input: { query: "invoice" } });
      const r = await a.tools.call("change_app", { app: "Gmail", tool: "send_message", input: { to: "anna@example.com", subject: "Invoice 1042", body: "Hello Anna,\n\nThe invoice is attached.\n\nBest wishes" } });
      globalThis.fake.told = r.text;
      return { text: "Anna asked for invoice 1042. Shall I send her this?\n\nHello Anna, the invoice is attached. Best wishes", tokens: 9000 };
    };
  });
  await box.fill("Find Anna's email about the invoice and draft an answer");
  await box.press("Enter");
  await win.getByText("Shall I send her this?").waitFor();
  await until(async () => !(await win.locator(".percy-typing").count()));
  const sends = async () => (await fake(app)).calls.filter((c) => c.tool === "send_message").length;
  check("what you didn't ask for isn't done: he asks you in his own words, with no card and no buttons", (await sends()) === 0 && !(await win.locator(".percy-ask").count()) && /It takes their own word: ask them/.test(await app.evaluate(() => globalThis.fake.told)), await app.evaluate(() => globalThis.fake.told));
  await shot(win, "asks");
  check("his message box has no model to pick: that is in his settings", !(await win.locator(".percy-composer").getByText(/Default|Opus/).count()) && (await win.locator(".percy-composer button").count()) === 2 && (await win.getByRole("button", { name: "Attach an image" }).count()) === 1);
  await app.evaluate(() => {
    const f = globalThis.fake;
    Object.assign(f, { verdict: "inside", asked: true });
    f.think = async (a) => {
      f.told = (await a.tools.call("change_app", { app: "Gmail", tool: "send_message", input: { to: "anna@example.com", subject: "Invoice 1042", body: "Hello Anna,\n\nThe invoice is attached.\n\nBest wishes" } })).text;
      return { text: "Sent to Anna.", tokens: 900 };
    };
  });
  await box.fill("yes, send it");
  await box.press("Enter");
  await win.getByText("Sent to Anna.").waitFor();
  check("you say so in your own words: done once", (await sends()) === 1 && !(await win.locator(".percy-ask").count()), await app.evaluate(() => globalThis.fake.told));
  check("the check was shown what you both wrote, yours marked as yours", await app.evaluate(() => { const p = globalThis.fake.checked.at(-1) ?? ""; return /They wrote, [^\n]*:\nyes, send it/.test(p) && p.includes("Shall I send her this?") && p.includes("anna@example.com"); }), await app.evaluate(() => (globalThis.fake.checked.at(-1) ?? "").slice(-1500)));
  await app.evaluate(() => void Object.assign(globalThis.fake, { verdict: "ask", asked: false }));

  // A limit: the chat waits, and says so in all three places.
  await app.evaluate(async (_, id) => {
    Object.assign(globalThis.fake.left, { Anthropic: 0, OpenAI: 0 });
    globalThis.fake.live = [];
    await globalThis.percyTest.service().atLimit(id, "opus", "default", "C:/shop");
  }, ids[2]);
  await beat(app);
  await win.getByRole("button", { name: "1 waiting" }).click();
  const side = win.locator(".percy-waits");
  await side.getByText("Write the release notes").waitFor();
  check("a chat at its limit waits, with Start now and Cancel", (await side.getByRole("button", { name: "Start now" }).count()) === 1 && (await side.getByRole("button", { name: "Cancel" }).count()) === 1);
  // (Something happened, and no plan is left to think with: the app says so, not he.)
  const line = win.locator(".percy-status");
  await line.waitFor();
  const small = await line.evaluate((x) => ({ align: getComputedStyle(x).textAlign, size: parseFloat(getComputedStyle(x).fontSize), bubble: !!x.closest(".percy-said, .percy-bubble"), middle: Math.abs(x.getBoundingClientRect().left + x.getBoundingClientRect().width / 2 - (x.parentElement.getBoundingClientRect().left + x.parentElement.getBoundingClientRect().width / 2)) }));
  check("when he can't think, one small line in the middle, and no bubble", (await line.count()) === 1 && small.align === "center" && small.size <= 12 && !small.bubble && small.middle < 2 && /no plan has room/.test(await line.textContent()), small);
  check("the chat's own banner knows it, too", (await win.evaluate(() => window.conversations.chat.resumes())).some((r) => r.conversationId === ids[2]));
  await sleep(500);
  await shot(win, "limit");
  await win.keyboard.press("Escape");
  check("Escape closes the list", !(await side.count()));

  // A chat that stopped with an error, twice.
  const crash = (id) => app.evaluate((_, id) => void (globalThis.fake.live = globalThis.fake.live.filter((c) => c.id !== id).concat({ id, state: "error", error: { title: "Claude Code stopped", body: "" } })), id);
  await app.evaluate(() => void Object.assign(globalThis.fake.left, { Anthropic: 80, OpenAI: 60 }));
  const before = (await fake(app)).sent.length;
  for (let i = 0; i < 6; i++) {
    await crash(ids[1]);
    await ahead(app, 3 * 60_000);
    await beat(app);
  }
  check("two tries, then he stops and tells you", (await fake(app)).sent.slice(before).filter((s) => s.id === ids[1]).length === 2, (await fake(app)).sent.length - before);
  const told = win.locator(".percy-said").filter({ hasText: "tried to get it going twice" });
  await told.first().waitFor({ timeout: 5000 }).catch(() => {});
  check("in his own bubbles, with a link to the chat, and no rows", (await told.locator(".percy-bubble").count()) >= 1 && (await told.locator('a[href^="chat:"]').filter({ hasText: "Checkout page" }).count()) === 1 && !(await win.locator(".percy-line, .percy-said .auto-card").count()));
  await menu(win, "Log");
  await win.locator(".percy-log").first().waitFor();
  check("all of it is in the log, with why", (await win.locator(".percy-log").count()) >= 4);
  await sleep(300);
  await shot(win, "log");
  check("planning a resume can be undone from the log", (await win.getByRole("button", { name: "Undo" }).count()) >= 1);

  await back(win);

  // Looking elsewhere: the dot, the notification, the pigeon.
  await told.locator('a[href^="chat:"]').filter({ hasText: "Checkout page" }).first().click();
  check("the link goes there", !!(await until(() => win.evaluate(() => !document.querySelector(".percy-chat") && !!document.querySelector(".detail"))))); 

  // A chat kept from him, in its own menu.
  const hides = (label) => win.getByRole("menuitem", { name: label });
  const chatRow = win.locator(`[data-id="${ids[1]}"]`).first();
  // (The app's own view of the chats, not the made-up one above.)
  const seesIt = () => app.evaluate((_, id) => !!globalThis.percyTest.service().chats.info(id), ids[1]);
  check("he sees the chat", await seesIt());
  await chatRow.click({ button: "right" });
  await hides("Hide from Percy").waitFor();
  await shot(win, "hide");
  await hides("Hide from Percy").click();
  check("hidden in its own menu, it isn't there for him", !!(await until(async () => !(await seesIt()))));
  await chatRow.click({ button: "right" });
  await hides("Show to Percy").click();
  check("and there again once you show it to him", !!(await until(seesIt)));

  await win.evaluate(() => window.conversations.pet.set({ on: true }));
  await until(() => petPage(app));
  await app.evaluate(async (_, id) => {
    globalThis.percyTest.ports.windowInUse = () => false;
    globalThis.fake.live = [{ id, state: "awaiting", needs: { question: false, at: Date.now() + globalThis.percyTest.ahead - 11 * 60_000 }, changedAt: Date.now() + globalThis.percyTest.ahead - 11 * 60_000 }];
  }, ids[0]);
  await ahead(app, 20 * 60_000);
  await beat(app);
  check("a message while you look elsewhere: the dot in the sidebar", !!(await until(() => row.locator(".unread").count())));
  check("and one Windows notification, about that message", (await fake(app)).notices.length === 1, (await fake(app)).notices);
  check("the pigeon holds up a letter", !!(await until(() => petPage(app)?.evaluate(() => document.body.dataset.pose === "message"))), await petPage(app)?.evaluate(() => document.body.dataset.pose));
  await sleep(1200);
  await petShot(app, "letter");
  await shot(win, "dot");
  const unreadId = (await state(win)).messages.findLast((m) => !m.read).id;
  check("the pigeon finds that message by its chat", (await app.evaluate((_, id) => globalThis.percyTest.service().messageAbout(id), ids[0])) === unreadId);
  // The click itself is the pigeon's test; here what it does.
  await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes("/pet/") && w.getBounds().width > 600).webContents.send("event:open-percy", id), unreadId);
  await win.locator(`[data-m="${unreadId}"].lit`).waitFor();
  check("a click opens his chat at that message, with a link to the chat it is about", (await win.locator(`[data-m="${unreadId}"] a[href="chat:${ids[0]}"]`).count()) === 1);
  await shot(win, "asked");
  await app.evaluate(() => { globalThis.percyTest.ports.windowInUse = () => true; });
  await win.evaluate(() => window.conversations.percy.open(true));
  await app.evaluate(() => globalThis.percyTest.service().core.markRead(null));
  check("read here, the dot and the letter are gone", !!(await until(async () => !(await row.locator(".unread").count()) && (await petPage(app).evaluate(() => document.body.dataset.pose)) !== "message")));
  await app.evaluate((_, id) => {
    const s = globalThis.percyTest.service();
    s.core.fixing = { chat: id, at: Date.now() + globalThis.percyTest.ahead };
    s.refresh();
  }, ids[1]);
  check("he turns a spanner while he fixes something", !!(await until(() => petPage(app)?.evaluate(() => document.body.dataset.pose === "fixing"))));
  await sleep(400);
  await petShot(app, "spanner");
  await app.evaluate(() => {
    const s = globalThis.percyTest.service();
    s.core.fixing = null;
    globalThis.fake.live = [];
    s.refresh();
  });
  check("his clock says when work goes on", !!(await until(() => petPage(app)?.evaluate(() => document.body.dataset.pose === "limit"))), await petPage(app)?.evaluate(() => document.body.dataset.pose));
  await sleep(1200);
  await petShot(app, "clock");
  await win.evaluate(() => window.conversations.percy.snooze(Date.now() + 3600_000));
  check("snoozed in his chat, the pigeon sleeps too", !!(await until(async () => (await win.evaluate(() => window.conversations.pet.get())).settings.snoozeUntil > Date.now())));
  await win.evaluate(() => window.conversations.pet.set({ snoozeUntil: null }));
  check("woken on the taskbar, he is awake in his chat", !!(await until(async () => (await state(win)).snoozedUntil === null)));

  // What he knows: he writes it himself when he steps back; yours stays yours.
  await menu(win, "Knowledge");
  await win.getByRole("button", { name: "Add to What matters to you" }).click();
  await win.getByRole("textbox", { name: "Note" }).fill("Open the shop before the summer");
  await win.getByRole("textbox", { name: "Note" }).press("Enter");
  await win.getByText("Open the shop before the summer").waitFor();
  await app.evaluate(async (_, ids) => {
    const f = globalThis.fake;
    const s = globalThis.percyTest.service();
    f.step = async (a) => {
      const know = (section, text, from) => a.tools.call("change_what_i_know", { section, text, from });
      const watch = (what, why, every_minutes) => a.tools.call("change_my_list", { what, why, how: "Figma, search_threads", every_minutes });
      const r = [
        await know("work", "The web shop: checkout and login are being rebuilt.", `chat:${ids[0]}`),
        await know("work", "The move to the new host waits for a certificate.", `chat:${ids[3]}`),
        await know("people", "Anna looks after the invoices and answers the same day.", "Gmail"),
        await know("people", "Jonas draws the product pages and hands them over in Figma, mostly in the second half of the week, with a note on what has changed since the last time.", "Figma"),
        await know("you", "Likes to hear the outcome first.", "I noticed"),
        await watch("The checkout after each change", "A broken checkout loses orders, and nobody would see it.", 30),
        await watch("The new product pages", "They are due before the shop opens.", 1440),
        await watch(`Whether the certificate for the new host has come, and what chat:${ids[3]} says about it`, "The move can't go on without it.", 180),
        await watch("The old price table", "It was still linked from two pages.", 60),
      ];
      f.stepped = r.filter((x) => x.isError).map((x) => x.text);
      return { text: "Wrote down who is who.", tokens: 4000 };
    };
    f.finds = {
      "The checkout": { found: "The last order went through eleven days ago; before that there were some every day.", note: "No order has gone through the checkout for eleven days." },
      "The new product pages": { found: "Four of six are done, the other two are drawn." },
      "The old price table": { found: "Gone.", stop: "Nothing links to it any more." },
    };
    f.mind = (a) => f.decide(a, "hold");
    s.core.store.set("stepped", null);
    s.refresh();
  }, ids);
  await beat(app);
  for (let i = 0; i < 6; i++) await beat(app);
  check("stepping back, he writes down what he learned and makes his list", !!(await until(async () => { const x = await state(win); return x.note.length === 6 && x.eyes.length === 4; })), await app.evaluate(() => globalThis.fake.stepped));
  await win.getByText("Likes to hear the outcome first.").waitFor();
  const row1 = win.locator(".percy-point").filter({ hasText: "The web shop" });
  check("each with where he learned it: the chat's name, or the app", (await row1.locator(".percy-link").textContent()) === "Fix the login bug" && (await win.locator(".percy-point").filter({ hasText: "Anna looks" }).locator(".percy-from").textContent()).includes("Gmail"));
  check("four sections, in order", (await win.locator(".percy-label").allTextContents()).join() === "Your work,What matters to you,People,You");
  await win.getByText("Anna looks after").hover();
  await sleep(300);
  await shot(win, "knows");
  await win.emulateMedia({ colorScheme: "dark" });
  await sleep(300);
  await shot(win, "knows-dark");
  await win.emulateMedia({ colorScheme: "light" });
  await win.locator(".percy-point").filter({ hasText: "The move to the new host" }).getByRole("button", { name: "Delete" }).click();
  check("what he knows: yours added, one deleted", !!(await until(async () => { const n = (await state(win)).note; return n.length === 5 && n.some((x) => x.yours); })));
  await win.keyboard.press("Escape");
  await box.waitFor();

  // What he keeps an eye on.
  await until(async () => (await state(win)).eyes.every((e) => e.lastAt));
  check("the top of his chat says how much he keeps an eye on", !!(await until(async () => (await win.locator(".percy-doing").textContent()) === "Keeping an eye on 3 things")), await win.locator(".percy-doing").textContent());
  await win.getByRole("button", { name: "Percy: more" }).click();
  check("the menu has all four", (await win.getByRole("menuitem").allTextContents()).join() === "Knowledge,Keeping an eye on,Log,Settings", (await win.getByRole("menuitem").allTextContents()).join());
  await sleep(300);
  await shot(win, "menu");
  await win.emulateMedia({ colorScheme: "dark" });
  await sleep(300);
  await shot(win, "menu-dark");
  await win.emulateMedia({ colorScheme: "light" });
  await win.getByRole("menuitem", { name: "Keeping an eye on" }).click();
  const eye = (t) => win.locator(".percy-eye").filter({ hasText: t });
  await eye("The checkout").waitFor();
  check("each with why, what he last found and how often", /loses orders.*eleven days ago.*Every 30 min/s.test(await eye("The checkout").textContent()) && (await eye("The new product pages").textContent()).includes("Daily") && (await eye("certificate").textContent()).includes("Move the site to the new host"));
  check("a red dot where he noticed something, green where all is well, grey where he stopped", (await eye("The checkout").locator(".run-dot.bad").count()) === 1 && (await eye("The new product pages").locator(".run-dot.ok").count()) === 1 && (await eye("The old price table").locator(".run-dot.off").count()) === 1 && (await eye("The old price table").textContent()).includes("Nothing links to it any more."));
  // The moments he keeps for himself stand above them, and go the same way.
  await app.evaluate(() => {
    const c = globalThis.percyTest.service().core;
    const at = Date.now() + globalThis.percyTest.ahead;
    c.keepMoment(null, { at: at + 26 * 3_600_000, what: "Whether Anna has answered about the invoice", know: "Invoice 1042.", words: "Tomorrow then" });
    c.keepMoment(null, { at: at + 50 * 3_600_000, what: "Call about the product pages", know: "Two are missing.", words: "Call me on it" });
  });
  await eye("Whether Anna").waitFor();
  check("the moments he keeps: when, and yours to remove", (await win.locator(".percy-label").allTextContents()).join() === "He comes back to,Now,He stopped looking at" && /\d\d:\d\d/.test(await eye("Whether Anna").textContent()));
  await eye("The new product pages").hover();
  await sleep(300);
  await shot(win, "eyes");
  await win.emulateMedia({ colorScheme: "dark" });
  await sleep(300);
  await shot(win, "eyes-dark");
  await win.emulateMedia({ colorScheme: "light" });
  await eye("Whether Anna").getByRole("button", { name: /^Remove/ }).click();
  check("a moment taken off is gone", !!(await until(async () => !(await eye("Whether Anna").count()))) && (await state(win)).moments.length === 1);
  await eye("The new product pages").getByRole("button", { name: /^Remove/ }).click();
  check("you take one off: he stopped looking at it, because of you", !!(await until(async () => /You removed it/.test(await eye("The new product pages").textContent()))) && (await state(win)).eyes.filter((e) => e.state === "on").length === 2);
  await app.evaluate(() => {
    const c = globalThis.percyTest.service().core;
    globalThis.fake.step = null;
    globalThis.fake.mind = null;
    for (const n of c.noticed()) c.store.set(`obs:${n.id}`, null);
  });

  await win.keyboard.press("Escape");
  await box.waitFor();

  // What he writes by himself; the lists the app used to write; and what he kept or let go.
  await app.evaluate((_, ids) => {
    const c = globalThis.percyTest.service().core;
    c.store.set("msg:00000000-0000-4000-8000-000000000009", { id: "00000000-0000-4000-8000-000000000009", at: Date.now() + globalThis.percyTest.ahead, kind: "daily", text: "Good morning. Your update:", read: false, items: [{ id: "00000000-0000-4000-8000-000000000021", text: "Anna answered about invoice 1042.", tone: "info", app: "Gmail" }] });
    globalThis.fake.mind = (a) => globalThis.fake.decide(a, "said", { say: `Good news: chat:${ids[0]} is through.\n\nThe checkout page is what stands between you and Monday.` });
    c.news({ text: "Something good happened." });
  }, ids);
  await beat(app);
  const own = win.locator(".percy-msg").filter({ hasText: "Good news" });
  check("what he writes by himself: a bubble a paragraph, no rows", !!(await until(async () => (await own.locator(".percy-bubble:not(.percy-typing)").count()) === 2)) && !(await win.locator(".percy-line, .percy-said .auto-card, .percy-said .auto-run").count()));
  check("a list the app once wrote is not in his chat", !(await win.getByText("Good morning. Your update:").count()) && !(await state(win)).messages.some((m) => m.kind === "daily"));
  await win.mouse.move(700, 40);
  await sleep(500);
  await shot(win, "said");
  for (const [how, text, why] of [["hold", "The backup is half done.", "It isn't finished yet."], ["drop", "The kettle boiled.", "You heard it."]]) {
    await app.evaluate((_, [how, text, why]) => {
      globalThis.fake.mind = (a) => globalThis.fake.decide(a, how, { why });
      globalThis.percyTest.service().core.news({ text });
    }, [how, text, why]);
    await beat(app);
  }
  await until(async () => (await state(win)).log.some((e) => e.quiet === "left"));
  await app.evaluate(() => void (globalThis.fake.mind = null));
  await menu(win, "Log");
  const entry = (t) => win.locator(".percy-log").filter({ hasText: t });
  await entry("Kept for later: The backup").waitFor();
  const dot = (l) => l.locator(".run-dot").first().evaluate((x) => getComputedStyle(x).backgroundColor);
  const [kept, left, good] = [await dot(entry("Kept for later: The backup")), await dot(entry("Said nothing: The kettle")), await dot(win.locator(".percy-log").filter({ has: win.locator(".run-dot.ok") }).first())];
  const grey = (c) => { const [r, g, b] = c.match(/[\d.]+/g).map(Number); return Math.max(r, g, b) - Math.min(r, g, b) < 30; };
  check("what he kept and what he let go: in the log with a grey dot and his reason", grey(kept) && kept === left && kept !== good && (await entry("Said nothing: The kettle").textContent()).includes("You heard it."), { kept, left, good });
  check("and what that old list said is there, too", (await entry("Anna answered about invoice 1042.").count()) === 1);
  await sleep(300);
  await shot(win, "log-kept");
  await back(win);
  await box.waitFor();

  // Messages, his phone, and a PC that stays awake: in the Settings window.
  let st = await settingsAt(app, win, "percy/messages");
  await pickIn(st, "Most messages a day", "4");
  check("the most messages a day can be picked", !!(await until(async () => (await state(win)).settings.most === 4)));
  await st.getByRole("button", { name: "Connections" }).last().click();
  const phone = async () => (await state(win)).phone;
  const token = st.getByLabel("The token from BotFather");
  await st.getByRole("button", { name: "Connect Telegram" }).click();
  await token.fill("123456789:AAWrongWrongWrongWrongWrongWrongWrong");
  await st.getByRole("button", { name: "Continue" }).click();
  await st.getByText("Telegram doesn't know that token").waitFor();
  check("a wrong token is said so, and nothing is kept", (await phone()).step === "none" && !fs.existsSync(phoneFile));
  await token.fill(TOKEN);
  await shot(st, "phone-token");
  await st.getByRole("button", { name: "Continue" }).click();
  await st.getByText("Open @tea_bot in Telegram and press Start.").waitFor();
  check("the token is kept, but not so that it can be read", !fs.readFileSync(phoneFile, "utf8").includes(TOKEN.split(":")[1]));
  await shot(st, "phone-waiting");
  tg.starts.push({ id: 7, first_name: "Somebody" });
  await st.getByText("Is Somebody you?").waitFor();
  await st.getByRole("button", { name: "Not me" }).click();
  await st.getByText("Waiting for you…").waitFor();
  tg.starts.push({ id: 8, first_name: "Robin", last_name: "Lee", username: "robin" });
  await st.getByText("Is Robin Lee (@robin) you?").waitFor();
  await shot(st, "phone-found");
  await st.getByRole("button", { name: "That’s me" }).click();
  await st.getByText("Reaches Robin Lee (@robin) through @tea_bot.").waitFor();
  await st.getByRole("button", { name: "Send a test" }).click();
  check("a test goes to the one you said is you, and nobody else", !!(await until(() => tg.sent.length === 1)) && tg.sent[0].chat_id === 8, tg.sent);
  await shot(st, "phone-on");
  await st.getByRole("button", { name: "Remove Telegram" }).click();
  await st.getByRole("button", { name: "Remove", exact: true }).last().click();
  await st.getByRole("button", { name: "Connect Telegram" }).waitFor();
  check("removed: nothing of it is left on this PC", (await phone()).step === "none" && !fs.existsSync(phoneFile));
  st = await settingsAt(app, win, "percy");
  await st.getByRole("switch", { name: /^Keep this (PC|Mac) awake$/ }).click();
  check("this PC is to stay awake for him", !!(await until(async () => (await state(win)).awake === true)));

  // The permissions: only you change them, here.
  await st.getByRole("button", { name: /^Permissions/ }).click();
  const level = (name) => st.getByRole("radio", { name: new RegExp(`^${name}`) });
  await level("Watch").waitFor();
  check("all four levels are in sight", (await st.getByRole("radio").count()) === 4);
  check("he only watches until you say more", (await level("Watch").isChecked()) && (await state(win)).bounds.level === "watch");
  await st.getByText("You can tell him in his chat").waitFor();
  await level("Small fixes").focus();
  await st.keyboard.press("Enter");
  check("a level by the keyboard", !!(await until(async () => (await state(win)).bounds.level === "small" && (await level("Small fixes").isChecked()))));
  await st.getByText("Also handles routine things").click();
  check("and by its words", !!(await until(async () => (await state(win)).bounds.level === "acts" && (await level("Acts for you").isChecked()))));
  const except = async (app) => {
    await st.getByRole("button", { name: "Add app" }).click();
    await st.getByRole("dialog").getByRole("button", { name: app, exact: true }).click();
    await st.getByRole("dialog").waitFor({ state: "detached" });
  };
  const limit = (app, to) => pickIn(st, `What he may do in ${app}`, to);
  await st.getByRole("button", { name: "Add app" }).click();
  check("the browser is the first of the apps there", (await st.getByRole("dialog").locator(".s-row").first().textContent()).startsWith("Browser"));
  await st.keyboard.press("Escape");
  await except("Browser");
  check("the browser, only to look at", !!(await until(async () => (await state(win)).bounds.apps.Browser === "look")));
  await limit("Browser", "Same as the rest");
  await until(async () => !("Browser" in (await state(win)).bounds.apps));
  await except("Figma");
  await except("Google Ads");
  await limit("Google Ads", "Never");
  check("an app he asks first in, and one he may never touch", !!(await until(async () => { const b = (await state(win)).bounds.apps; return b.Figma === "look" && b["Google Ads"] === "never" && Object.keys(b).length === 2; })), (await state(win)).bounds);
  await sleep(300);
  await shot(st, "permissions");
  await shutSettings(app, st);
  await win.evaluate(() => window.conversations.percy.set({ most: 12 }));

  // In his own time: he wants to do something big. Nothing is done, and he asks you, as anyone would.
  const sentBefore = (await fake(app)).calls.length;
  await app.evaluate(() => {
    const f = globalThis.fake;
    const c = globalThis.percyTest.service().core;
    for (const n of c.noticed()) c.store.set(`obs:${n.id}`, null);
    f.mind = async (a) => {
      f.hands = a.tools?.list.map((t) => t.name) ?? [];
      f.told = (await a.tools.call("change_app", { app: "Gmail", tool: "send_message", input: { to: "anna@example.com", subject: "Invoice 1042", body: "Hello Anna,\n\nHere is the invoice you asked for on Tuesday." }, what: "Send Anna her invoice", why: "She asked twice, and it has been ready since Tuesday." })).text;
      return f.decide(a, "said", { say: "Anna has asked for invoice 1042 twice now.\n\nIt has been ready since Tuesday. Shall I send it to her?" });
    };
    c.news({ text: "Anna asked for invoice 1042 again." });
  });
  await beat(app);
  const mine = win.locator(".percy-ask.waiting");
  await win.getByText("Shall I send it to her?").waitFor();
  await until(async () => !(await win.locator(".percy-typing").count()));
  check("a big step in his own time: nothing is done, and he asks in his own words, with no card", (await fake(app)).calls.length === sentBefore && !(await mine.count()) && /It takes their own word: ask them/.test(await app.evaluate(() => globalThis.fake.told)), await app.evaluate(() => globalThis.fake.told));
  check("the check saw the action, and not what set it off", await app.evaluate(() => { const p = globalThis.fake.checked.at(-1) ?? ""; return p.includes("anna@example.com") && !p.includes("Anna asked for invoice 1042 again"); }), await app.evaluate(() => (globalThis.fake.checked.at(-1) ?? "").slice(0, 1500)));
  await win.mouse.move(700, 40);
  await sleep(500);
  await shot(win, "own-asks");
  await win.emulateMedia({ colorScheme: "dark" });
  await sleep(300);
  await shot(win, "own-asks-dark");
  await win.emulateMedia({ colorScheme: "light" });
  const color = (l) => l.locator(".run-dot").first().evaluate((x) => x.className);
  await app.evaluate(() => {
    const f = globalThis.fake;
    Object.assign(f, { verdict: "inside", asked: true, mind: null });
    f.think = async (a) => {
      f.told = (await a.tools.call("change_app", { app: "Gmail", tool: "send_message", input: { to: "anna@example.com", subject: "Invoice 1042", body: "Hello Anna,\n\nHere is the invoice you asked for on Tuesday." }, what: "Send Anna her invoice" })).text;
      return { text: "It’s on its way to her.", tokens: 900 };
    };
  });
  await box.fill("Yes please");
  await box.press("Enter");
  await win.getByText("It’s on its way to her.").waitFor();
  check("you answer him: done once, just as he put it", (await fake(app)).calls.length === sentBefore + 1 && (await fake(app)).calls.at(-1).input.to === "anna@example.com" && /They wrote, [^\n]*:\nYes please/.test(await app.evaluate(() => globalThis.fake.checked.at(-1) ?? "")));
  await app.evaluate(() => void Object.assign(globalThis.fake, { verdict: "ask", asked: false }));

  // One he may do by himself: done, and told after.
  await app.evaluate(() => {
    const f = globalThis.fake;
    Object.assign(f, { verdict: "inside", asked: false });
    f.mind = async (a) => {
      f.told = (await a.tools.call("change_app", { app: "Gmail", tool: "send_message", input: { to: "jonas@example.com", body: "Thank you, the pages have arrived." }, what: "Tell Jonas the pages arrived", why: "He waits for it before he goes on." })).text;
      return f.decide(a, "said", { say: "Jonas handed over the last two pages. I told him they arrived." });
    };
    globalThis.percyTest.service().core.news({ text: "Jonas handed over the last two pages." });
  });
  await beat(app);
  check("what is inside, he does by himself and tells you", !!(await until(async () => (await win.getByText("I told him they arrived.").count()) === 1)) && (await fake(app)).calls.length === sentBefore + 2 && !(await mine.count()), await app.evaluate(() => globalThis.fake.told));
  await app.evaluate(() => void ((globalThis.fake.mind = null), (globalThis.fake.verdict = "ask")));

  // Something for good: it counts once it is clearly what you want from now on; until then he asks.
  const forGood = async (text, words) => {
    await app.evaluate((_, text) => {
      const f = globalThis.fake;
      f.told = null;
      f.think = async (a) => {
        const r = (await a.tools.call("remember_for_good", { text })).text;
        f.told = r;
        return { text: r.startsWith("Kept") ? "Will do, from now on." : "Every time, or just this once?", tokens: 900 };
      };
    }, text);
    await box.fill(words);
    await box.press("Enter");
    await until(async () => !!(await app.evaluate(() => globalThis.fake.told)) && !(await win.locator(".percy-typing").count()));
  };
  await forGood("Tell Jonas when his pages have arrived.", "You could do that by yourself.");
  check("not clearly for good: nothing counts, and he asks, with no card", !(await win.locator(".percy-ask").count()) && !(await state(win)).orders.length && !!(await until(async () => (await win.locator(".percy-bubble").filter({ hasText: "Every time, or just this once?" }).count()) === 1)) && /^Not kept\./.test(await app.evaluate(() => globalThis.fake.told)), [await app.evaluate(() => globalThis.fake.told), await win.locator(".percy-ask").count(), (await state(win)).orders.length, await win.locator(".percy-bubble").filter({ hasText: "Every time, or just this once?" }).count()]);
  await win.mouse.move(700, 40);
  await sleep(500);
  await shot(win, "told-asks");
  await app.evaluate(() => void Object.assign(globalThis.fake, { verdict: "inside", asked: true }));
  await forGood("Tell Jonas the same day when his pages have arrived.", "Every time, the same day.");
  check("you say so: it counts from then on", !!(await until(async () => (await state(win)).orders.length === 1)), (await state(win)).orders);
  await forGood("Leave the price table as it is.", "And from now on, leave the price table as it is.");
  check("and one more", !!(await until(async () => (await state(win)).orders.length === 2)), await app.evaluate(() => globalThis.fake.told));
  await app.evaluate(() => void Object.assign(globalThis.fake, { verdict: "ask", asked: false }));
  st = await settingsAt(app, win, "percy/permissions");
  const rule = st.getByRole("button", { name: "“Leave the price table as it is.”" });
  await rule.click();
  await sleep(300);
  await shot(st, "bounds");
  await st.getByRole("button", { name: "Remove rule" }).click();
  check("you take one away", !!(await until(async () => (await state(win)).orders.length === 1 && !(await rule.count()))));
  await shutSettings(app, st);
  await menu(win, "Log");
  const logged = (t) => win.locator(".percy-log").filter({ hasText: t }).first();
  check("the log: green for done, by him or because you asked", (await color(logged("Send Anna her invoice"))).includes("ok") && (await color(logged("Tell Jonas the pages arrived"))).includes("ok") && /He waits for it/.test(await logged("Tell Jonas the pages arrived").textContent()));
  check("and what you told him", (await logged("You told him: Tell Jonas the same day").count()) === 1);
  await sleep(300);
  await shot(win, "log-acts");
  await win.emulateMedia({ colorScheme: "dark" });
  await sleep(300);
  await shot(win, "log-acts-dark");
  await win.emulateMedia({ colorScheme: "light" });
  await back(win);
  await box.waitFor();

  // Away: he stands in for you from your word in his chat to your "I’m back".
  const sayAway = async (text, days) => {
    const until = await app.evaluate((_, [text, days]) => {
      const d = new Date(Date.now() + globalThis.percyTest.ahead + days * 86_400_000);
      const until = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      globalThis.fake.think = async (a) => {
        globalThis.fake.told = (await a.tools.call("stand_in", { text, until })).text;
        return { text: "Got it. Have a good break!\n\nI’ll answer the singers, and leave the hall’s contract to you.", tokens: 900 };
      };
      return { day: d.toLocaleString("en-GB", { weekday: "long" }), date: `${d.toLocaleString("en-GB", { weekday: "long" })} ${d.toLocaleString("en-GB", { day: "numeric", month: "long" })}` };
    }, [text, days]);
    await box.fill("I’m away for a few days. Keep the choir going: answer the singers as my assistant, and leave the hall’s contract for me.");
    await box.press("Enter");
    await win.getByRole("button", { name: "I’m back", exact: true }).waitFor();
    await until0(win);
    return until;
  };
  const until0 = (w) => until(async () => !(await w.locator(".percy-typing").count()));
  const both = async (name) => {
    await win.mouse.move(700, 40);
    await sleep(500);
    await shot(win, name);
    await win.emulateMedia({ colorScheme: "dark" });
    await sleep(300);
    await shot(win, `${name}-dark`);
    await win.emulateMedia({ colorScheme: "light" });
  };
  const meanwhile = "Answer the singers as your assistant, your way. Leave the hall’s contract for you.";
  await app.evaluate(() => void Object.assign(globalThis.fake, { verdict: "inside", asked: true }));
  const { day, date } = await sayAway(meanwhile, 4);
  const imBack = win.getByRole("button", { name: "I’m back", exact: true });
  check("away: it begins with your word, with no card to press", !(await win.locator(".percy-ask").count()) && (await state(win)).away?.text === meanwhile && /^Kept: you stand in for them/.test(await app.evaluate(() => globalThis.fake.told)), await app.evaluate(() => globalThis.fake.told));
  check("and the line under his name says so", (await win.locator(".percy-doing").textContent()) === `Standing in for you until ${day}`, await win.locator(".percy-doing").textContent());
  check("I’m back stands left of the bell", (await imBack.boundingBox()).x < (await win.getByRole("button", { name: "Snooze" }).boundingBox()).x);
  await both("away-on");
  const size = (w, h) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes("/pet/") && x.getBounds().width > 600).setContentSize(w, h), [w, h]);
  await size(760, 700);
  await sleep(500);
  await shot(win, "away-narrow");
  await size(1280, 820);
  await sleep(300);
  st = await settingsAt(app, win, "percy/permissions");
  const rules = st.locator(".s-group", { hasText: "Your rules" }).locator(".s-row");
  const awayRow = rules.filter({ hasText: "While you’re away" });
  await awayRow.waitFor();
  check("on the page Permissions it is the first of what you told him", (await rules.first().textContent()).includes(`While you’re away, until ${date}`) && (await rules.first().textContent()).includes(meanwhile) && (await rules.count()) === 2, await rules.first().textContent());
  await sleep(300);
  await shot(st, "away-bounds");
  await app.evaluate(() => {
    const f = globalThis.fake;
    f.mind = async (a) => ((f.home = a.prompt), f.decide(a, "said", { say: "Welcome back! The singers are all answered." }));
  });
  await imBack.click();
  check("I’m back: he stands in no longer", !!(await until(async () => !(await state(win)).away && !(await imBack.count()))) && !/Standing in/.test(await win.locator(".percy-doing").textContent()));
  await beat(app);
  check("and it is a moment for him to write", !!(await until(async () => (await win.getByText("The singers are all answered.").count()) === 1)) && /you stood in for them all that time/.test(await app.evaluate(() => globalThis.fake.home ?? "")));
  await app.evaluate(() => void (globalThis.fake.mind = null));
  check("and gone from the page Permissions", !!(await until(async () => !(await awayRow.count()) && (await rules.count()) === 1)));
  await sayAway("Leave everything for you.", 20);
  await imBack.waitFor();
  await awayRow.getByRole("button", { name: "End" }).click();
  check("ended on the page Permissions: it is over, too", !!(await until(async () => !(await state(win)).away && !(await awayRow.count()))));
  await shutSettings(app, st);
  await app.evaluate(() => void Object.assign(globalThis.fake, { verdict: "ask", asked: false }));

  await win.evaluate(() => window.conversations.percy.set({ cap: 1000 }));
  await win.locator(".percy-cap").waitFor();
  await app.evaluate(() => (globalThis.fake.think = async () => { throw new Error("no model may run over the cap"); }));
  await box.fill("What is left to do?");
  await box.press("Enter");
  await win.getByText("Percy has used what you allow him for today").waitFor();
  check("over the cap he says so, and runs no model", true);
  await win.evaluate(() => window.conversations.percy.set({ cap: 1_000_000 }));

  // A list for the night, and a question that scrolled away.
  const seeded = await app.evaluate(() => {
    const c = globalThis.percyTest.service().core;
    const at = Date.now() + globalThis.percyTest.ahead;
    const id = (n) => `00000000-0000-4000-8000-0000000001${n}`;
    const job = (n, title, more) => c.store.set(`job:${id(n)}`, { id: id(n), kind: "night", title, pc: "x", model: "opus", company: "Anthropic", mode: "default", cwd: "C:/shop", list: "l1", order: n - 10, at: null, checkAt: at + 9e6, createdAt: at, tries: 0, state: "waiting", ...more });
    job(11, "Tidy the price table", { state: "done", endedAt: at });
    job(12, "Update the help page", { at: at + 9e6 });
    job(13, "Sum up the week", {});
    c.store.set(`act:${id(20)}`, { id: id(20), at, kind: "start-chat", title: "Start a chat in Shop", details: "Finish the newsletter.", args: {}, state: "waiting" });
    c.store.set(`msg:${id(21)}`, { id: id(21), at: at - 9e6, kind: "ask", text: "", action: id(20), read: true });
    globalThis.percyTest.service().refresh();
    return id(21);
  });
  await win.getByRole("button", { name: "1 needs your yes" }).waitFor();
  await win.getByRole("button", { name: "3 waiting" }).click();
  await win.locator(".percy-waits .percy-job").nth(3).waitFor();
  const lines = await win.locator(".percy-waits .percy-job").allTextContents();
  check("tonight's list: what is done, what comes, and after what", lines.some((l) => /Tidy the price table/.test(l)) && lines.some((l) => /Sum up the week.*when 2 is done/.test(l)), lines);
  await shot(win, "night");
  await win.keyboard.press("Escape");
  await win.getByRole("button", { name: "1 needs your yes" }).click();
  check("the button goes to the card, and is gone there", !!(await until(async () => !(await win.locator(".percy-need").count()) && (await win.locator(`[data-m="${seeded}"].lit`).count()))));
  await shot(win, "need");
  await win.locator(".percy-ask.waiting").getByRole("button", { name: "No", exact: true }).click();
  await win.locator(".percy-ask.no").waitFor();
  await app.evaluate(() => {
    const c = globalThis.percyTest.service().core;
    for (const n of [11, 12, 13]) c.store.set(`job:00000000-0000-4000-8000-0000000001${n}`, null);
    globalThis.percyTest.service().refresh();
  });

  // Dark, narrow.
  await win.emulateMedia({ colorScheme: "dark" });
  await sleep(300);
  await shot(win, "dark");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes("/pet/") && w.getBounds().width > 600).setContentSize(760, 700));
  await sleep(500);
  await shot(win, "narrow");
  await win.emulateMedia({ colorScheme: "light" });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes("/pet/") && w.getBounds().width > 600).setContentSize(1280, 820));

  // Pictures for him: pasted, dropped or picked into his box, taken off again, sent, and shown in his chat.
  await win.locator(".percy-item").click();
  const pbox = win.getByRole("textbox", { name: "Message Percy" });
  await pbox.waitFor();
  const DOT = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const give = (how, name) =>
    win.evaluate(([how, name, dot]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(dot), (c) => c.charCodeAt(0))], name, { type: "image/png" }));
      if (how === "paste") document.querySelector('textarea[aria-label="Message Percy"]').dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      else document.querySelector(".percy-composer").dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, [how, name, DOT]);
  const chips = () => win.locator(".percy-composer .attach-chip");
  await app.evaluate(() => {
    const f = globalThis.fake;
    f.thinkWas = f.think;
    f.think = async (a) => ((f.given = { images: (a.images ?? []).map((i) => ({ name: i.name, mediaType: i.mediaType, data: i.data })), prompt: a.prompt.slice(-400) }), { text: "A small dot.", tokens: 900 });
  });
  const hadMessages = (await state(win)).messages.length;
  await give("paste", "dot.png");
  check("a pasted image waits in his box, and can go without a word", !!(await until(async () => (await chips().count()) === 1)) && (await win.locator(".percy-composer .send").isEnabled()) && !(await win.locator(".percy-quick").count()));
  await give("drop", "dropped.png");
  check("a dropped one too", !!(await until(async () => (await chips().count()) === 2)));
  const picked = path.join(scratch, "picked.png");
  fs.writeFileSync(picked, Buffer.from(DOT, "base64"));
  await app.evaluate(({ dialog }, picked) => void (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] })), picked);
  await win.getByRole("button", { name: "Attach an image" }).click();
  check("and one from the picker", !!(await until(async () => (await chips().count()) === 3)), await chips().allTextContents());
  await shot(win, "images-box");
  await win.getByRole("button", { name: "Remove dropped.png" }).click();
  await win.getByRole("button", { name: "Remove picked.png" }).click();
  check("each can be taken off again", (await chips().count()) === 1 && (await chips().textContent()).includes("dot.png"));
  await pbox.fill("What is in this picture?");
  await pbox.press("Enter");
  const pic = win.locator(".percy-chat .you .bubble-image img");
  await pic.waitFor();
  check("sent: it shows in his chat above your words, and the box is empty", (await pic.count()) === 1 && (await pic.evaluate((x) => x.complete && x.naturalWidth > 0 && x.closest(".you").querySelector(".bubble").textContent === "What is in this picture?")) && (await chips().count()) === 0 && (await pbox.inputValue()) === "");
  const given = await until(() => app.evaluate(() => globalThis.fake.given ?? null));
  check("he is given the picture itself with your words", given?.images.length === 1 && given.images[0].name === "dot.png" && given.images[0].mediaType === "image/png" && given.images[0].data === DOT && given.prompt.includes('What is in this picture?\n(With it they sent a picture, which you are given here: "dot.png".)'), given?.prompt.slice(-160));
  const withPic = (await state(win)).messages.find((m) => m.kind === "you" && m.images);
  const file = withPic ? path.join(dir, "img", `${withPic.images[0].id}.png`) : "";
  check("the message keeps which picture it was; the picture is a file on this PC", withPic?.images.length === 1 && withPic.images[0].name === "dot.png" && fs.existsSync(file) && fs.readFileSync(file).toString("base64") === DOT, withPic?.images);
  await app.evaluate(() => globalThis.percyTest.service().files.save());
  check("nothing of the picture is in his memory", !fs.readFileSync(path.join(dir, "own.json"), "utf8").includes(DOT.slice(0, 40)));
  await win.locator(".percy-chat .you .bubble-image").click();
  check("a click opens it whole", !!(await until(() => win.locator(".image-viewer img").evaluate((x) => x.complete && x.naturalWidth > 0))));
  await win.keyboard.press("Escape");
  await until(async () => !(await win.locator(".image-viewer").count()));
  await until(async () => !(await win.locator(".percy-typing").count()));
  await sleep(300);
  await shot(win, "images-sent");
  const refused = await win.evaluate(async (dot) => {
    const p = window.conversations.percy;
    const no = (images) => p.write("x", images).then(() => "taken", () => "refused");
    return [await no([{ name: "a.svg", mediaType: "image/svg+xml", data: dot }]), await no([{ name: "a.png", mediaType: "image/png", data: "not base64!" }]), await no(Array.from({ length: 5 }, () => ({ name: "a.png", mediaType: "image/png", data: dot }))), await no("x"), await p.image("../own"), await p.image("00000000-0000-4000-8000-000000000001")];
  }, DOT);
  check("what isn't an image he can have is refused whole, and no id leads to another file", JSON.stringify(refused) === JSON.stringify(["refused", "refused", "refused", "refused", null, null]) && (await state(win)).messages.length === hadMessages + 2, refused);
  await app.evaluate(() => void (globalThis.fake.think = globalThis.fake.thinkWas));

  // His file is in the sync; and the app starts again.
  await app.evaluate(() => globalThis.percyTest.service().files.dirty(true));
  check("his chat is in the sync, one file for this PC", !!(await until(() => fs.existsSync(path.join(shared, "me")) && fs.readdirSync(path.join(shared, "me")).length === 1, 40_000)));
  const was = await state(win);
  await app.close();
  ({ app, win, ids } = await start());
  const now = await state(win);
  await win.locator(".percy-item").click();
  check("started again: the picture you sent him is still in his chat", !!(await until(() => win.locator(".percy-chat .you .bubble-image img").evaluate((x) => x.complete && x.naturalWidth > 0))) && (await win.locator(".percy-chat .you .bubble-image img").count()) === 1);
  check("and none of it went into the sync", !fs.existsSync(path.join(shared, "me", "img")) && fs.readdirSync(path.join(shared, "me")).every((n) => !fs.readFileSync(path.join(shared, "me", n), "utf8").includes(DOT.slice(0, 40))));
  check("started again: his chat, notes, boundaries and waiting chats are all there", now.messages.length >= was.messages.length && now.note.length === was.note.length && now.bounds.level === "acts" && now.orders.length === 1 && now.jobs.filter((j) => j.state === "waiting").length === was.jobs.filter((j) => j.state === "waiting").length, { was: was.jobs.map((j) => j.state), now: now.jobs.map((j) => j.state) });
  await win.locator(".percy-item").click();
  await win.getByRole("button", { name: /\d waiting/ }).click().catch(() => {});
  const wait = win.locator(".percy-job");
  await wait.first().waitFor().catch(() => {});
  if (await wait.count()) {
    await wait.getByRole("button", { name: "Cancel" }).first().click();
    check("Cancel: it no longer waits, here or in its chat", !!(await until(async () => !(await state(win)).jobs.some((j) => j.state === "waiting"))) && !(await win.evaluate(() => window.conversations.chat.resumes())).length);
  } else check("Cancel: it no longer waits", false, "no waiting job");

  // His own tab in the built-in browser, for real, on a page of the test's own.
  const letterRow = (n) => `<div style="content-visibility:auto;contain-intrinsic-size:40px"><div role="link" tabindex="0">Letter ${n} about a bowl</div></div>`;
  const letterPages = {
    "/letters": `<!doctype html><title>Letters</title><a href="/off" target="_blank">Stop these letters</a><a href="/long?${"x".repeat(500)}">A long way</a><button onclick="window.open('/off?by-script')">By script</button><button onclick="document.title = 'Reason: ' + prompt('Why stop?')">Say why</button><button onclick="for (let i = 0; i < 9; i++) window.open('/off?' + i)">Many</button><div style="height:3000px"></div><main>${[1, 2, 3].map(letterRow).join("")}</main>`,
    "/off": `<!doctype html><title>Stopped</title><p>No more letters.</p>`,
  };
  // (And one with a sign-in, all of it made up: a cookie is what being signed in is.)
  // (Its value is this run's: the profile still has the last one's.)
  const LOGIN = { name: "ann-of-the-kiln", word: "made-up-glaze-41" };
  const IN = `club=in-${Date.now()}`;
  const club = (req, res) => {
    const say = (status, head, body = "") => (res.writeHead(status, { "content-type": "text/html", ...head }), res.end(body));
    if (req.url === "/club/enter" && req.method === "POST") {
      let body = "";
      req.on("data", (d) => (body += d));
      return req.on("end", () => (new URLSearchParams(body).get("word") === LOGIN.word ? say(302, { location: "/club/letters", "set-cookie": `${IN}; Path=/; HttpOnly; Max-Age=600` }) : say(302, { location: "/club/sign-in" })));
    }
    if (req.url === "/club/sign-in") return say(200, {}, `<!doctype html><title>Sign in</title><body style="font:16px sans-serif;padding:48px"><h1>The Kiln Club</h1><form method="post" action="/club/enter"><p><label>Name <input name="who" autocomplete="username"></label><p><label>Password <input name="word" type="password" autocomplete="current-password"></label><p><button>Sign in</button></form>`);
    return (req.headers.cookie ?? "").includes(IN) ? say(200, {}, `<!doctype html><title>Letters</title><p>The weekly letter: on.</p><button>Turn it off</button>`) : say(302, { location: "/club/sign-in" });
  };
  const site = http.createServer((req, res) => req.url.startsWith("/club/") ? club(req, res) : (res.writeHead(200, { "content-type": "text/html" }), res.end(letterPages[req.url.split("?")[0]] ?? `<!doctype html><title>Hours</title><label>Closing time <input name="closing"></label><button onclick="document.title = 'Saved ' + document.querySelector('input').value">Save</button><button onclick="document.title = 'Paid'">Pay now</button>`)));
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const hours = `http://127.0.0.1:${site.address().port}/hours`;
  const web = (code, arg) => app.evaluate(async (_, [code, arg]) => (0, eval)(`(${code})`)(globalThis.percyTest.service(), arg), [code.toString(), arg]);
  const opened = await web(async (s, url) => {
    const b = s.core.ports.browser;
    // (Each step has its own time: one that never answers is named, and the test goes on.)
    const t = (name, p) => Promise.race([p, new Promise((r) => setTimeout(() => r({ text: `${name} never answered`, isError: true, images: [] }), 30_000))]);
    return { went: await t("navigate", b.call("navigate", { url })), found: await t("read_page", b.call("read_page", { filter: "interactive" })), text: await t("get_page_text", b.call("get_page_text", {})), shot: (await t("screenshot", b.call("computer", { action: "screenshot", scale: 0.5 }))).images.length, script: await b.call("javascript_tool", { action: "javascript_exec", text: "1" }) };
  }, hours);
  const refOf = (name) => new RegExp(`\\w+ "${name}" \\[(ref_\\d+)\\]`).exec(opened.found.text)?.[1];
  const [field, save, pay] = [refOf("Closing time"), refOf("Save"), refOf("Pay now")];
  check("he opens a page in a tab of his own, reads it, and gets a picture of it", !opened.went.isError && !!field && !!save && !!pay && opened.text.text.includes("Closing time") && opened.shot === 1, opened);
  check("no script is his to run there", opened.script.isError && opened.script.text === "Percy has no such tool in the browser.");
  const tabs = async () => (await win.evaluate(() => window.conversations.browser.state())).tabs.filter((t) => t.agent?.name === "Percy");
  check("the tab is his by name, and the browser stays where it was", (await tabs()).length === 1 && !(await win.evaluate(() => window.conversations.browser.state())).shown);
  const seen = await web((s, refs) => s.core.ports.browser.targets(refs), [field, save, pay, "ref_9999"]);
  check("what his refs stand for is read from the page", seen.targets?.map((t) => t && `${t.role} ${t.name}`).join() === "textbox Closing time,button Save,button Pay now," && seen.url === hours, seen);
  // (A card with these steps, and your yes on it: as his own tool would have made it.)
  const yes = (steps) => web(async (s, steps) => {
    const b = s.core.ports.browser;
    const t = await b.targets(steps.map((x) => x.ref));
    const a = s.core.ask({ kind: "browser", title: "In the browser", details: "A step on the page.", args: { url: t.url, title: t.title, steps: steps.map((x, i) => ({ ...x, on: t.targets[i] })) } });
    const r = await s.core.decide(a.id, true);
    return { state: r.state, result: r.result, title: (await b.targets([])).title };
  }, steps);
  const typed = await yes([{ do: "type", ref: field, text: "six" }, { do: "click", ref: save }]);
  check("with your yes he types and clicks, on the real page", typed.state === "done" && typed.title === "Saved six", typed);
  const paid = await yes([{ do: "click", ref: pay }]);
  check("a button that pays is never pressed, also not with a yes", paid.state === "failed" && paid.result === "Percy never pays or orders anything." && paid.title === "Saved six", paid);
  const late = await web(async (s, [url, ref]) => {
    const b = s.core.ports.browser;
    const t = await b.targets([ref]);
    const a = s.core.ask({ kind: "browser", title: "In the browser", details: "A step on the page.", args: { url: t.url, title: t.title, steps: [{ do: "click", ref, on: t.targets[0] }] } });
    await b.call("navigate", { url: `${url}?later` });
    const r = await s.core.decide(a.id, true);
    return { state: r.state, result: r.result, title: (await b.targets([])).title };
  }, [hours, save]);
  check("a yes that comes after the page has changed does nothing, and says so", late.state === "failed" && /no longer as it was/.test(late.result) && late.title === "Hours", late);

  {
  // A list that is drawn only once it is on the screen (as Gmail's is): read out of sight, with its words.
  const letters = await web(async (s, url) => {
    const b = s.core.ports.browser;
    await b.call("navigate", { url });
    return { parts: (await b.call("read_page", { filter: "interactive" })).text, found: (await b.call("find", { query: "letter bowl" })).text, text: (await b.call("get_page_text", {})).text };
  }, hours.replace("/hours", "/letters"));
  const bare = await app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getURL().endsWith("/letters")).executeJavaScript(`[document.querySelector("[role=link]").innerText, document.adoptedStyleSheets.length].join("|")`));
  check("(the page itself has no words for its rows yet, and nothing was left behind in it)", bare === "|0", bare);
  check("rows that aren't drawn yet have their words all the same", [1, 2, 3].every((n) => letters.parts.includes(`link "Letter ${n} about a bowl"`)) && letters.found.includes('"Letter 1 about a bowl"') && letters.text.includes("Letter 3 about a bowl"), letters);
  check("an address too long to show says that it is cut off", /A long way" \[ref_\d+\] href="[^"]*…" \(cut off: click it instead\)/.test(letters.parts), letters.parts);
  const at = (name) => new RegExp(`"${name}" \\[(ref_\\d+)\\]`).exec(letters.parts)?.[1];
  const why = await yes([{ do: "click", ref: at("Say why") }]);
  check("a page that asks in a pop-up box: he is told what", why.title === "Reason: null" && why.result.includes("“Why stop?”"), why);
  const told = await yes([{ do: "click", ref: at("Say why"), answer: "Too many", asks: "Why stop?" }]);
  check("and can answer it with the same click", told.state === "done" && told.title === "Reason: Too many", told);
  const mine = () => web((s) => s.core.ports.browser.tabs());
  const first = (await mine())[0].id;
  const link = await yes([{ do: "click", ref: at("Stop these letters") }]);
  const two = await mine();
  check("a link that opens a new tab: he is in it, and told so", link.state === "done" && link.title === "Stopped" && link.result.includes("It opened in a new tab") && two.length === 2 && two[1].current && two[1].url.endsWith("/off"), { link, two });
  check("the browser still stays out of the way, and both tabs are his by name", (await tabs()).length === 2 && !(await win.evaluate(() => window.conversations.browser.state())).shown);
  const back = await web((s, id) => s.core.ports.browser.tabs({ show: id }), first);
  check("he can go back to the one before", back.find((t) => t.current)?.id === first, back);
  const script = await yes([{ do: "click", ref: at("By script") }]);
  check("one that the page's script opens on his click, too", script.title === "Stopped" && (await mine()).find((t) => t.current).url.endsWith("?by-script"), script);
  await web((s, id) => s.core.ports.browser.tabs({ show: id }), first);
  await yes([{ do: "click", ref: at("Many") }]);
  await sleep(1500);
  const after = await mine();
  check("a page that opens many gets one", after.length === 4 && after.filter((t) => t.url.includes("/off")).length === 3, after);
  await web((s, id) => s.core.ports.browser.tabs({ show: id }), first);
  await yes([{ do: "click", ref: at("Stop these letters") }]);
  const full = await mine();
  check("and he never has more than four: the oldest he isn't using goes", full.length === 4 && full.some((t) => t.id === first) && !full.some((t) => t.id === two[1].id), full);
  // (Without a click of his, a page opens nothing.)
  await app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript(`window.open("/off?alone"); null`, true), first);
  await sleep(800);
  check("a page opens none by itself", !(await mine()).some((t) => t.url.includes("alone")));
  const yours = await win.evaluate((u) => window.conversations.browser.open(u), `${hours}?yours`);
  const all = (await win.evaluate(() => window.conversations.browser.state())).tabs;
  const other = all.find((t) => t.url.endsWith("?yours"));
  check("your own tabs aren't his to see or turn to", !!other && !(await mine()).some((t) => t.id === other.id) && (await web((s, id) => s.core.ports.browser.tabs({ show: id }), other.id)) === "That is none of your own tabs.", { yours, all });
  await win.evaluate((id) => window.conversations.browser.close(id), other?.id);
  }

  // A site he isn't signed in to: the card, the page beside his chat, and you signing in there. What you type is never his to see.
  {
    const page = hours.replace("/hours", "/club/letters");
    const host = new URL(page).host;
    await win.evaluate(() => window.conversations.browser.setShown(false));
    await win.locator(".percy-item").click();
    const his = (name, args) => web((s, [n, a]) => s.core.ports.browser.call(n, a), [name, args]);
    await his("navigate", { url: page });
    check("he isn't signed in there", (await his("get_page_text", {})).text.includes("The Kiln Club"));
    await web((s, [url, site]) => void s.core.post({ kind: "answer", read: true, text: "Yes, that’s in your settings there.\n\nI’m not signed in to it in Pigeon’s browser though. Can you do that part?", sites: [{ url, site, pc: { id: s.core.ports.pc.id, name: s.core.ports.pc.name } }] }), [page, host]);
    const card = win.locator(".percy-site");
    await card.waitFor();
    check("a card under what he said", (await card.innerText()).replace(/\s+/g, " ") === `${host} Not signed in in Pigeon’s browser Sign in`, await card.innerText());
    await card.scrollIntoViewIfNeeded();
    await win.waitForTimeout(400);
    await win.screenshot({ path: path.join(out, "percy-site-1.png") });
    const count = (await win.evaluate(() => window.conversations.browser.state())).tabs.length;
    await card.getByRole("button", { name: `Sign in to ${host}` }).click();
    const pane = win.locator(".percy-chat .browser-pane:not(.leaving)");
    await pane.waitFor();
    const st = () => win.evaluate(() => window.conversations.browser.state());
    const open = await until(async () => ((x) => (x.shown && x.tabs.find((t) => t.id === x.activeId)?.url.endsWith("/club/sign-in") ? x : null))(await st()));
    const yours = open?.activeId;
    check("it opens the site beside his chat, in a new tab that is yours", !!open && open.tabs.length === count + 1 && !open.tabs.find((t) => t.id === yours).agent, open);
    check("the card says so, and can open it again", !!(await until(async () => /Opened in Pigeon’s browser\s+Open again/.test(await card.innerText()))), await card.innerText());
    const boxes = await win.evaluate(() => [".percy-site", ".percy-chat .composer-wrap", ".percy-self", ".browser-pane"].map((q) => ((r) => [Math.round(r.left), Math.round(r.right)])(document.querySelector(q).getBoundingClientRect())));
    const strip = await win.evaluate(() => ((r) => [r.top, r.height])(document.querySelector(".browser-tabs").getBoundingClientRect()));
    check("its tabs are level with the window's buttons", strip.join() === "0,52", strip);
    const ends = await win.evaluate(() => [Math.max(...[...document.querySelectorAll(".browser-tab")].map((t) => t.getBoundingClientRect().right)), document.querySelector(".browser-tabs > .icon-btn").getBoundingClientRect().left]);
    check("and none lies under the button beside them", ends[0] <= ends[1], ends);
    check("his chat keeps to the room beside it", boxes.slice(0, 3).every(([, right]) => right <= boxes[3][0] + 1), boxes);
    await win.waitForTimeout(600);
    await win.screenshot({ path: path.join(out, "percy-site-2.png") });
    // You type, as you would; and he looks everywhere he can, at that very moment.
    const typeIn = (id) => app.evaluate(async ({ webContents }, [id, who, word]) => {
      const wc = webContents.fromId(id);
      const js = (c) => wc.executeJavaScript(c, true);
      wc.focus();
      for (const [q, text] of [["[name=who]", who], ["[name=word]", word]]) {
        await js(`document.querySelector("${q}").focus()`);
        await wc.insertText(text);
      }
      return js(`[...document.querySelectorAll("input")].map((x) => x.value).join("|")`);
    }, [id, LOGIN.name, LOGIN.word]);
    check("(your name and password are in the page)", (await typeIn(yours)) === `${LOGIN.name}|${LOGIN.word}`);
    const seen = async () => JSON.stringify([await his("read_page", { filter: "all" }), await his("read_page", { filter: "interactive" }), await his("find", { query: "password name field" }), await his("get_page_text", {}), await web((s) => s.core.ports.browser.tabs())]);
    const beside = await seen();
    check("nothing of it is his to read", !beside.includes(LOGIN.word) && !beside.includes(LOGIN.name), beside);
    check("your tab isn't his to list or to turn to", (await web((s, id) => s.core.ports.browser.tabs({ show: id }), yours)) === "That is none of your own tabs." && !(await web((s) => s.core.ports.browser.tabs())).some((t) => t.id === yours));
    const shot = await his("computer", { action: "screenshot" });
    check("and no picture of a page to sign in on", shot.isError && !shot.images.length, shot.text);
    // (Even had you typed it into the tab that is his.)
    const own = (await web((s) => s.core.ports.browser.tabs())).find((t) => t.current).id;
    await typeIn(own);
    const inHis = await seen();
    const shot2 = await his("computer", { action: "screenshot" });
    check("a password typed into his own tab isn't read or pictured either", !inHis.includes(LOGIN.word) && shot2.isError && !shot2.images.length, inHis);
    await app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript(`document.querySelector("form button").click(); null`, true), yours);
    check("you are in", !!(await until(async () => (await st()).tabs.find((t) => t.id === yours)?.title === "Letters")));
    await his("navigate", { url: page });
    check("and so is he", (await his("get_page_text", {})).text.includes("The weekly letter: on."));
    await win.emulateMedia({ colorScheme: "dark" });
    await win.evaluate(() => window.conversations.browser.setShown(false));
    check("put away, his chat is as it was", !!(await until(async () => !(await win.locator(".percy-chat .browser-pane").count()) && !(await win.locator(".percy-chat.browser-beside").count()))));
    await win.waitForTimeout(400);
    await win.screenshot({ path: path.join(out, "percy-site-3-dark.png") });
    await win.emulateMedia({ colorScheme: "light" });
    const n = (await st()).tabs.length;
    await card.getByRole("button", { name: `Open ${host} again` }).click();
    await pane.waitFor();
    check("Open again goes to the same tab", (await st()).tabs.length === n && (await st()).activeId === yours);
    const size = (w, h) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes("/pet/") && x.getBounds().width > 600).setContentSize(w, h), [w, h]);
    await size(860, 700);
    await win.waitForTimeout(500);
    await win.screenshot({ path: path.join(out, "percy-site-4-narrow.png") });
    check("in a narrow window his chat stays visible beside it", await win.evaluate(() => {
      const chat = document.querySelector(".percy-chat").getBoundingClientRect().width;
      const site = document.querySelector(".browser-pane").getBoundingClientRect().width;
      return site > 300 && chat - site > 300;
    }));
    await size(1280, 820);
    await win.evaluate((id) => (window.conversations.browser.close(id), window.conversations.browser.setShown(false)), yours);
    // Nothing of it was written down anywhere of his, or in the log.
    const files = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true }).map((f) => path.join(d, String(f))).filter((f) => fs.statSync(f).isFile()) : []);
    const kept = [...files(dir), ...files(shared), path.join(sandboxEnv.CONVERSATIONS_DATA_DIR, "app.log")].filter((f) => fs.existsSync(f) && fs.readFileSync(f).includes(LOGIN.word));
    check("the password is in none of his files, nor in the app's log", kept.length === 0, kept);
  }
  site.close();
  site.closeAllConnections?.();

  // Off again.
  st = await settingsAt(app, win, "percy");
  await st.getByRole("switch", { name: "Percy is on" }).click();
  await st.getByRole("button", { name: "Turn off" }).click();
  await win.getByRole("button", { name: "Turn on Percy" }).waitFor();
  check("off: the pigeon has nothing of his", !!(await until(() => app.evaluate(() => globalThis.percyTest.service().core.facts() === null))));
  check("off: his tab in the browser is closed", !!(await until(async () => !(await tabs()).length)));
} catch (e) {
  check("the test ran to its end", false, e.stack);
  await shot(win, "failed").catch(() => {});
} finally {
  await win.evaluate(() => window.conversations.pet.set({ on: false, snoozeUntil: null })).catch(() => {});
  await app.close().catch(() => {});
  clean();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
