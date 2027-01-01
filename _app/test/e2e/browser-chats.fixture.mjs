// Run by browser-layout.e2e.mjs. Two local model clients with no AI service.
import assert from "node:assert/strict";

export async function checkChats({ app, win, ids, base }) {
  const state = () => win.evaluate(() => window.conversations.browser.state());
  const until = async (f) => {
    for (let i = 0; i < 100; i++) {
      const s = await state();
      if (f(s)) return s;
      await win.waitForTimeout(60);
    }
    throw new Error("Browser did not settle: " + JSON.stringify(await state()));
  };
  const select = async (n) => {
    await win.locator(".row").filter({ hasText: "Sample chat " + n }).click();
    await win.locator(".detail-title").getByText("Sample chat " + n).waitFor();
    return until((s) => s.scope === ids[n] && !s.tabs.some((t) => t.loading));
  };
  const js = (id, script) => app.evaluate(({ webContents }, [id, script]) => webContents.fromId(id).executeJavaScript(script, true), [id, script]);
  const alive = (id) => app.evaluate(({ webContents }, id) => !!webContents.fromId(id), id);
  const open = async (url) => {
    await win.evaluate((u) => window.conversations.browser.open(u), url);
    return (await until((s) => s.tabs.some((t) => t.id === s.activeId && t.url === url && !t.loading))).activeId;
  };
  const show = (on) => win.evaluate((on) => window.conversations.browser.setShown(on), on);
  const chat = (n) => app.evaluate((_, id) => globalThis.testBrowserChat("gpt-test", id, true), ids[n]);
  let request = 0;
  const call = async (url, name, args) => {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++request, method: "tools/call", params: { name, arguments: args } }),
      signal: AbortSignal.timeout(30000) });
    return (await response.json()).result;
  };
  const modelTab = async (url) => {
    const reply = await call(url, "tabs_context_mcp", { createIfEmpty: true });
    assert.ok(!reply.isError, reply.content[0].text);
    return JSON.parse(reply.content[0].text).availableTabs[0].tabId;
  };
  const first = (await select(0)).activeId;
  await js(first, "document.cookie='shared=sample; path=/'; document.querySelector('input').value='draft'; document.querySelector('input').dispatchEvent(new Event('input',{bubbles:true})); void 0");
  const old = await open(base + "/history");
  await win.evaluate((u) => window.conversations.browser.navigate(u), base + "/middle");
  await until((s) => s.canGoBack && s.tabs.at(-1).url.endsWith("/middle") && !s.tabs.at(-1).loading);
  await win.evaluate((u) => window.conversations.browser.navigate(u), base + "/last");
  await until((s) => s.tabs.at(-1).url.endsWith("/last") && !s.tabs.at(-1).loading);
  await win.evaluate(() => window.conversations.browser.back());
  await until((s) => s.canGoForward && s.tabs.at(-1).url.endsWith("/middle"));
  await show(false);
  assert.equal((await select(1)).tabs.length, 0, "a second conversation starts empty");
  const second = await open(base + "/second");
  assert.match(await js(second, "document.cookie"), /shared=sample/);
  await win.evaluate(async (id) => {
    const b = window.conversations.browser;
    await b.select(id);
    await b.close(id);
  }, old);
  assert.equal((await state()).activeId, second);
  const earlier = await select(0);
  assert.equal(earlier.shown, false);
  assert.equal(earlier.activeId, old);
  assert.ok(earlier.canGoBack && earlier.canGoForward);
  assert.equal((await select(1)).activeId, second);
  assert.equal((await state()).shown, true);
  const a = await chat(0), b = await chat(1);
  const ta = await modelTab(a), tb = await modelTab(b);
  assert.notEqual(ta, tb);
  assert.ok(!(await state()).tabs.some((t) => t.id === ta));
  for (const [url, other] of [[a, tb], [b, ta], [b, first], [a, old]]) {
    assert.ok((await call(url, "read_page", { tabId: other })).isError, "a foreign or personal tab is refused");
  }
  const pages = await Promise.all([[a, ta, "/a"], [b, tb, "/b"]].map(([url, tabId, path]) =>
    call(url, "navigate", { tabId, url: base + path })));
  for (const p of pages) assert.ok(!p.isError, p.content[0].text);
  assert.equal(await js(ta, "location.pathname"), "/a");
  assert.equal(await js(tb, "location.pathname"), "/b");
  assert.equal((await state()).activeId, second);
  // A hung read in a background chat has its own deadline. The visible
  // chat keeps working, and the first one's queue is usable afterwards.
  await pausePage(app, ta);
  try {
    const stuck = call(a, "get_page_text", { tabId: ta });
    const other = await call(b, "get_page_text", { tabId: tb });
    assert.ok(!other.isError && other.content[0].text.includes("Test page"));
    const result = await stuck;
    assert.ok(result.isError && /stopped answering/.test(result.content[0].text));
  } finally {
    await resumePage(app, ta);
  }
  assert.ok(!(await call(a, "get_page_text", { tabId: ta })).isError);
  await app.evaluate(() => globalThis.testBrowserTrim());
  for (let i = 0; i < 50 && await alive(old); i++) await win.waitForTimeout(40);
  assert.equal(await alive(old), false, "inactive clean page released");
  assert.equal(await alive(ta), true, "background model retained");
  assert.equal(await js(first, "document.querySelector('input').value"), "draft");
  await select(0);
  await show(true);
  const restored = await until((s) => s.canGoBack && s.canGoForward && s.tabs.some((t) => t.id === s.activeId && !t.loading && t.url.endsWith("/middle")));
  assert.notEqual(restored.activeId, old);
  await win.evaluate(() => window.conversations.browser.forward());
  await until((s) => s.tabs.some((t) => t.id === s.activeId && t.url.endsWith("/last")));
  await win.keyboard.press("Control+n");
  await until((s) => s.scope.startsWith("new:") && !s.open);
  const draftTab = await open(base + "/draft");
  await win.locator(".browser-pane").waitFor();
  // Simulate a first message receiving its id with a model already browsing there.
  await win.evaluate(async (id) => {
    const b = window.conversations.browser;
    await b.adopt((await b.state()).scope, id);
  }, ids[1]);
  const adopted = await select(1);
  assert.ok(adopted.tabs.some((t) => t.id === tb));
  assert.equal(adopted.activeId, draftTab);
  assert.ok(!(await select(0)).tabs.some((t) => t.id === draftTab));
  console.log("Chat isolation, shared login, model permissions, memory and draft checks passed");
  await checkPercy(app, win, base);
}

async function pausePage(app, tabId) {
  await app.evaluate(async ({ webContents }, id) => {
    const dbg = webContents.fromId(id).debugger;
    dbg.attach();
    await dbg.sendCommand("Debugger.enable");
    await dbg.sendCommand("Debugger.pause");
  }, tabId);
}

async function resumePage(app, tabId) {
  await app.evaluate(async ({ webContents }, id) => {
    const dbg = webContents.fromId(id)?.debugger;
    if (dbg?.isAttached()) {
      await dbg.sendCommand("Debugger.resume").catch(() => {});
      dbg.detach();
    }
  }, tabId);
}

async function checkPercy(app, win, base) {
  const call = (tool, args = {}) => app.evaluate((_, [tool, args]) => globalThis.testPercyWeb.call(tool, args), [tool, args]);
  const tabs = () => app.evaluate(() => globalThis.testPercyWeb.tabs());
  const go = (page) => call("navigate", { url: base + page });
  const main = await app.browserWindow(win);
  await main.evaluate((w) => w.hide());
  const initial = await go("/login");
  assert.ok(!initial.isError, initial.text);
  const old = (await tabs())[0].id;
  assert.ok((await call("get_page_text")).text.includes("Test page"));
  // Freeze a real document mid-read. A timed-out read must not keep every
  // future request behind it while listing tabs still works.
  await pausePage(app, old);
  try {
    const hung = await call("get_page_text");
    assert.ok(hung.isError, hung.text);
    assert.ok((await call("navigate", { url: "back" })).isError);
    assert.equal((await tabs()).length, 1);
    assert.ok((await tabs()).some((t) => t.id === old && t.url.endsWith("/login")));
    const next = await go("/recovered");
    console.log("Hidden Percy page after a stalled read", next.text);
    assert.ok(!next.isError && (await tabs()).some((t) => t.current && t.url.endsWith("/recovered")));
  } finally {
    await resumePage(app, old);
    await main.evaluate((w) => w.show());
  }
  const edit = (await tabs()).find((t) => t.current).id;
  await app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript(`
    document.querySelector("input").value = "unsent";
    onbeforeunload = (e) => { e.preventDefault(); e.returnValue = true; };
    void 0`, true), edit);
  const kept = await go("/leave");
  console.log("Leave site response", kept.text);
  assert.ok(kept.isError && /unsaved/.test(kept.text));
  assert.ok(!(await go("/leave")).isError);
  assert.equal(await app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript('document.querySelector("input").value'), edit), "unsent");
  const stopped = await go("/hang");
  assert.ok(stopped.isError, "never report the previous page after a load stall");
  assert.ok(!(await go("/final")).isError);
  assert.ok((await tabs()).some((t) => t.current && t.url.endsWith("/final")));
  await app.evaluate(() => globalThis.testPercyWeb.close());
  console.log("Percy kept unsaved changes and recovered from a silent server and a stalled renderer");
}
