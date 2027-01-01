// End-to-end: what a page does after a model's click in the built-in browser. A new tab opens (however the page asks
// for it) and the model is told which; text asked for in a pop-up box (window.prompt) is told and can be answered, with
// the same approval as any press; and a tab that isn't on the screen, or whose window is hidden, takes the first click
// and gives a picture. Pages served here only.
//   node test/e2e/browser-opens.e2e.mjs
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || detail === "" ? "" : `  (${(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 700)})`}`);
  if (!ok) failed++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const posts = [];
const pages = {
  "/start": `<title>Start</title>
    <button onclick="document.title = window.open('/next') ? 'got it' : 'got nothing'">By address</button>
    <button onclick="const w = window.open(''); w.location = '/next?filled'">Empty first</button>
    <a href="/next?link" target="_blank">A link</a>
    <form method="post" action="/sent" target="_blank"><input type="hidden" name="day" value="monday"><button>Send on</button></form>
    <button onclick="setTimeout(() => window.open('/next?late'), 1500)">Later</button>
    <button onclick="window.open('mailto:a@b.example')">Not a page</button>
    <button onclick="window.open('/shut')">Shuts itself</button>
    <button onclick="window.open('http://localhost:' + location.port + '/next')">Elsewhere</button>`,
  "/next": `<title>Next page</title><p>Here.</p><input type="file" aria-label="Papers">`,
  "/shut": `<title>Shut</title><script>setTimeout(() => window.close(), 300)</script>`,
  "/ask": `<title>Ask</title><button onclick="document.title = 'said ' + JSON.stringify(prompt('Why not?', 'because'))">Turn down</button>
    <button onclick="document.title = 'said ' + JSON.stringify(prompt('Pay for it with which card?'))">Go on</button>
    <button onclick="let n = +(sessionStorage.n || 0); sessionStorage.n = n + 1; document.title = 'said ' + JSON.stringify(prompt('Question ' + n))">Changes</button>
    <button onclick="document.title = 'said ' + confirm('Really?')">Sure</button>`,
  "/fade": `<title>Fade</title><style>#over { position: fixed; inset: 0; background: #0006; transition: opacity .4s } .gone { opacity: 0 }</style>
    <button onclick="document.title = 'pressed'">Under</button><input placeholder="Words"><script>
    const over = document.body.appendChild(Object.assign(document.createElement("div"), { id: "over", ontransitionend() { this.remove(); } })); setTimeout(() => (over.className = "gone"), 300);</script>`,
};
const server = http.createServer((q, s) => {
  const at = q.url.split("?")[0];
  let body = "";
  q.on("data", (d) => (body += d));
  q.on("end", () => {
    if (q.method === "POST") posts.push(`${at} ${body}`);
    s.writeHead(200, { "content-type": "text/html" });
    s.end(`<!doctype html>${pages[at] ?? "<title>Sent</title>"}`);
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const app = await electron.launch({ args: [root], cwd: root, env: launchEnv({ CONVERSATIONS_TEST_BROWSER_TOOLS: "1" }), timeout: 60_000 });
const win = await app.firstWindow();
// (Playwright answers every box by itself, unless somebody listens.)
let boxes = [];
app.context().on("dialog", (d) => boxes.push(d));
let rpc = 0;
const call = async (url, name, args = {}) => {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpc, method: "tools/call", params: { name, arguments: args } }), signal: AbortSignal.timeout(30_000) });
  const { isError, content } = (await r.json()).result;
  const text = content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  let is = {};
  try { is = JSON.parse(text); } catch {}
  return { err: !!isError, text, is, picture: content.some((c) => c.type === "image") };
};
const chat = (id, mode) => app.evaluate((_, [i, m]) => globalThis.testBrowserChat("claude-opus-5-5", i, m), [id, mode]);
const asked = (id) => app.evaluate((_, i) => globalThis.testBrowserAsked(i), id);
const prefs = (change) => app.evaluate((_, c) => globalThis.testBrowserPrefs(c), change);
const state = () => win.evaluate(() => window.conversations.browser.state());
const js = (id, code) => app.evaluate(({ webContents }, [i, c]) => webContents.fromId(i).executeJavaScript(c), [id, code]);
const open = async (u, page, tabId) => {
  tabId ??= (await call(u, "tabs_context_mcp", { createIfEmpty: true })).is.availableTabs[0].tabId;
  await call(u, "navigate", { url: base + page, tabId });
  return tabId;
};
const click = async (u, tabId, name, more = {}) => {
  const tree = (await call(u, "read_page", { tabId })).text;
  return call(u, "computer", { action: "left_click", ref: new RegExp(`"${name}" \\[(ref_\\d+)\\]`).exec(tree)?.[1], tabId, ...more });
};
try {
  const main = await app.browserWindow(win);
  await main.evaluate((w) => (w.setContentSize(1440, 900), w.show()));
  await wait(2000);
  await win.evaluate(() => window.conversations.browser.setShown(false));

  // 1. New tabs, in a chat whose tab isn't on the screen
  const focus = (scope) => app.evaluate((_, id) => globalThis.testBrowserScope(id), scope);
  await focus("opens");
  const u = await chat("opens", "auto");
  const t = await open(u, "/start");
  const a = await click(u, t, "By address");
  check("a click that opens a new tab opens it, and the chat is told which", a.is.newTab === true && a.is.tabId !== t && a.is.title === "Next page" && a.is.note.includes(`tabId ${a.is.tabId}`), a);
  check("…and the page that opened it got its window", (await js(t, "document.title")) === "got it");
  const all = (await call(u, "tabs_context_mcp")).is.availableTabs.map((x) => x.tabId);
  check("both tabs are the chat's, the new one first", all.join() === [a.is.tabId, t].join(), all);
  check("it can read the new one, and then the first again", (await call(u, "get_page_text", { tabId: a.is.tabId })).text.includes("Here.") && (await call(u, "get_page_text", { tabId: t })).text.includes("By address"));
  const other = await chat("opens-other", "auto");
  await open(other, "/next");
  const theirs = await call(other, "read_page", { tabId: a.is.tabId });
  check("another chat can't use it", theirs.err && /isn't this chat's tab/.test(theirs.text), theirs);
  const b = await click(u, t, "Empty first");
  check("a window opened empty and filled in after is a tab too", b.is.newTab === true && (await js(b.is.tabId, "location.search")) === "?filled", b);
  const c = await click(u, t, "A link");
  check("a link to a new tab opens it", c.is.newTab === true && c.is.url.endsWith("?link"), c);
  const d = await click(u, t, "Send on");
  check("a form sent to a new tab arrives with what it sends", d.is.newTab === true && posts.join() === "/sent day=monday", posts);
  const mine = (await call(u, "tabs_context_mcp")).is.availableTabs.map((x) => x.tabId);
  check("four at most: the oldest it isn't in went", mine.length === 4 && mine.includes(t) && !mine.includes(a.is.tabId), mine);
  const e = await click(u, t, "Not a page");
  check("what isn't a web page stays blocked, and that is said", !e.is.newTab && /isn't a web page, so it was blocked/.test(e.is.note), e);
  await click(u, t, "Later");
  await wait(1800);
  const late = await call(u, "get_page_text", { tabId: t });
  check("a tab that opens a while after the click is told with the next answer", /opened a new tab: tabId \d+/.test(late.text), late);
  await js(t, "window.open('/next?alone'); null");
  await wait(5200);
  await js(t, "window.open('/next?alone'); null");
  await wait(300);
  const alone = await call(u, "get_page_text", { tabId: t });
  check("a page opens none by itself, and that is said", /by itself/.test(alone.text) && !(await state()).tabs.some((x) => x.url.includes("alone")), alone);
  await prefs({ site: base.replace("127.0.0.1", "localhost"), access: "block" });
  const far = await click(u, t, "Elsewhere");
  await prefs({ site: base.replace("127.0.0.1", "localhost"), access: null });
  check("a blocked site doesn't open in a new tab either", !far.is.newTab && /blocked for models/.test(far.is.stopped ?? ""), far);
  await click(u, t, "Shuts itself");
  await wait(900);
  const left = (await state()).tabs;
  check("a page that closes its own window takes its tab along, and the chat goes on", !left.some((x) => x.url.endsWith("/shut")) && !(await call(u, "read_page", { tabId: t })).err, left);
  await win.evaluate((id) => window.conversations.browser.select(id), t);
  const seen = await click(u, t, "By address");
  check("where you were looking at the tab, you see the new one", (await state()).activeId === seen.is.tabId, seen);

  // 2. Text asked for in a pop-up box
  const q = await chat("asks", "default");
  const k = await open(q, "/ask");
  const none = await click(q, k, "Turn down", { prompt_answer: "early" });
  check("nothing was asked yet: there is nothing to answer", none.err && (await js(k, "document.title")) === "Ask", none);
  const first = await click(q, k, "Turn down");
  check("what the page asks is told, and cancelled", first.is.title === "said null" && first.is.note.includes("“Why not?”") && first.is.note.includes("“because”"), first);
  const again = await click(q, k, "Turn down", { prompt_answer: "too far away" });
  const card = (await asked("asks")).at(-1);
  check("the same click with an answer gives it", again.is.title === 'said "too far away"', again);
  check("…and the card showed the question and the answer", card.body.includes("Why not?") && card.body.includes("too far away"), card);
  await click(q, k, "Changes");
  const changed = await click(q, k, "Changes", { prompt_answer: "yes" });
  check("another question than the one approved gets no answer", changed.is.title === "said null" && changed.is.note.includes("“Question 1”"), changed);
  await app.evaluate(() => globalThis.testBrowserMode("asks", "auto"));
  await click(q, k, "Go on");
  const cards = (await asked("asks")).length;
  await click(q, k, "Go on", { prompt_answer: "the blue one" });
  check("on Auto, a question about paying still asks you", (await asked("asks")).length === cards + 1, await asked("asks"));
  await click(q, k, "Sure");
  await wait(300);
  const held = await call(q, "read_page", { tabId: k });
  check("a yes-or-no box stays yours: the chat is told that it waits for you", boxes.length === 1 && held.err && held.text.includes("“Really?”"), { held, boxes: boxes.length });
  await boxes[0]?.accept();
  await wait(300);
  check("…and goes on once you have answered", (await call(q, "read_page", { tabId: k })).text.startsWith("Page: said true"));
  // Your own click on it, in a tab of yours.
  await win.evaluate((x) => window.conversations.browser.open(x), `${base}/ask`);
  await wait(800);
  const yours = (await state()).activeId;
  await js(yours, "document.querySelector('button').click()");
  check("in your own tab, a line above the page says what was asked", /Why not\?/.test((await state()).tabs.find((x) => x.id === yours).notice ?? ""), await state());
  await win.evaluate((id) => window.conversations.browser.close(id), yours);

  // A page a script ran in keeps no hold on another one that is given something of yours.
  await prefs({ setting: "allowScripts", value: true });
  await focus("scripts");
  const s = await chat("scripts", "auto");
  const from = await open(s, "/start");
  const made = (await click(s, from, "By address")).is.tabId;
  await call(s, "javascript_tool", { action: "javascript_exec", text: "1", tabId: from });
  const papers = /"Papers" \[(ref_\d+)\]/.exec((await call(s, "read_page", { tabId: made })).text)?.[1];
  const give = () => call(s, "file_upload", { paths: [fileURLToPath(import.meta.url)], ref: papers, tabId: made });
  const kept = await give();
  check("a script ran in the tab this one was opened from: it is loaded afresh before a file goes in, and that tab is closed", kept.err && /A script ran on this page/.test(kept.text) && !(await state()).tabs.some((x) => x.id === from), kept);
  await call(s, "javascript_tool", { action: "javascript_exec", text: "1", tabId: made });
  await call(s, "navigate", { url: `${base}/start`, tabId: made });
  await call(s, "javascript_tool", { action: "javascript_exec", text: "1", tabId: made });
  const cut = await click(s, made, "By address");
  check("after a script, a new tab still opens, but without a tie to the page", cut.is.newTab === true && (await js(made, "document.title")) === "got nothing" && (await js(cut.is.tabId, "String(window.opener)")) === "null", cut);
  await prefs({ setting: "allowScripts", value: false });

  // 3. Out of sight
  await win.evaluate(() => window.conversations.browser.setShown(false));
  await win.evaluate(() => { const i = document.body.appendChild(document.createElement("input")); i.id = "typing"; i.focus(); });
  const unseen = async (what) => {
    const f = await chat(`unseen-${what}`, "auto");
    const n = await open(f, "/fade");
    const hit = await click(f, n, "Under");
    check(`${what}: the first click on a page lands, once what fades over it is gone`, !hit.err && hit.is.title === "pressed", hit);
    await click(f, n, "Words");
    await call(f, "computer", { action: "type", text: "six", tabId: n });
    await call(f, "computer", { action: "key", text: "x", tabId: n });
    check(`${what}: typing and keys arrive`, (await js(n, "document.querySelector('input').value")) === "sixx");
    const t0 = Date.now();
    const shot = await call(f, "computer", { action: "screenshot", tabId: n });
    check(`${what}: a picture of it, soon`, shot.picture && Date.now() - t0 < 4000, shot.text);
    return n;
  };
  await unseen("beside nothing");
  check("what you were typing in keeps the keyboard", (await win.evaluate(() => document.activeElement.id)) === "typing" && (await main.evaluate((w) => w.webContents.isFocused() || !w.isFocused())));
  const pair = await Promise.all([unseen("two at once, one"), unseen("two at once, the other")]);
  await focus("unseen-two at once, one");
  await win.evaluate(async (id) => (await window.conversations.browser.setShown(true), window.conversations.browser.select(id)), pair[0]);
  await main.evaluate((w) => w.hide());
  await wait(500);
  await unseen("window hidden");
  await main.evaluate((w) => w.show());
  await wait(500);
  const extra = () => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().filter((w) => w.getOpacity() === 0).length);
  check("one window of no size is what it takes", (await extra()) === 1);
  for (const scope of ["opens", "opens-other", "asks", "scripts", "unseen-beside nothing", "unseen-two at once, one", "unseen-two at once, the other", "unseen-window hidden"]) {
    for (const x of (await focus(scope)).tabs) await win.evaluate((id) => window.conversations.browser.close(id), x.id);
  }
  await wait(300);
  check("…and it goes with the tabs", (await extra()) === 0);
} catch (e) {
  check("no unexpected error", false, String(e.stack));
} finally {
  await app.close();
  server.close();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
