// Photographs the phone app's screens (the preview server must be on: see main.tsx).
//   node test/phone-preview/shots.mjs <dir> [dark] [name …]
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const W = Number(process.env.W ?? 412); // (narrow phones are 360, and 320 with big text)
const [dir, ...rest] = process.argv.slice(2);
const dark = rest.includes("dark");
const only = rest.filter((x) => x !== "dark");
fs.mkdirSync(dir, { recursive: true });
const tap = (sel) => async (p) => void (await p.locator(sel).first().click());
const SCREENS = {
  home: ["home"], "home-empty": ["empty&none&nothing"], "home-off": ["offline"], hint: ["hint", (p) => p.waitForTimeout(700)],
  typing: ["idle", async (p) => { await p.locator(".composer textarea").click(); await p.keyboard.type("Make the header a little smaller on phones"); await p.setViewportSize({ width: W, height: 560 }); }],
  "typing-chat": ["chat&idle", async (p) => { await p.locator(".composer textarea").click(); await p.setViewportSize({ width: W, height: 480 }); }],
  "typing-bypass": ["chat&bypass", async (p) => { await p.locator(".composer textarea").click(); await p.setViewportSize({ width: W, height: 480 }); }],
  "typing-home": ["home", async (p) => { await p.locator(".composer textarea").click(); await p.setViewportSize({ width: W, height: 480 }); }],
  "search-start": ["page=search", (p) => p.waitForTimeout(300)],
  drawer: ["drawer"], team: ["drawer&team"], usage: ["sheet=usage"], runon: ["sheet=run-on&two"],
  chat: ["chat&idle"], running: ["chat"], workflow: ["chat&workflow"], failed: ["chat&failed"], autorun: ["chat&autorun"], allow: ["chat&allow"], question: ["chat&question"], limit: ["chat&limit"], notthere: ["chat&idle&notthere&two"], getting: ["chat&idle&notthere&getting"], bypass: ["chat&bypass"],
  agents: ["chat&workflow", tap(".agent-bar-open")], title: ["chat&idle", tap(".ph-header .mid")],
  models: ["chat&idle", tap('.composer .chip[aria-label="Model"]')],
  modes: ["chat&idle", async (p) => { await p.locator(".composer textarea").click(); await p.locator('.composer .chip[aria-label^="Permission"]').click(); }],
  move: ["chat&idle&sheet=move"], tags: ["chat&idle&sheet=tags"], rename: ["chat&idle&sheet=rename"], workspaces: ["sheet=workspaces"],
  needs: ["tab=needs"], "needs-none": ["tab=needs&nothing&idle"],
  percy: ["tab=percy"], "percy-off": ["tab=percy&percyoff"], "percy-old": ["tab=percy&old"], "percy-about": ["tab=percy&page=percy"], "percy-eyes": ["tab=percy&page=percy-eyes"], "percy-knows": ["tab=percy&page=percy-knows"], "percy-log": ["tab=percy&page=percy-log"], "percy-bounds": ["tab=percy&page=percy-bounds"], "percy-settings": ["tab=percy&page=percy-settings"],
  "call-calling": ["tab=percy&call=calling"], "call-on": ["tab=percy&call=on"], "call-looking": ["tab=percy&call=looking"], "call-muted": ["tab=percy&call=muted"],
  "call-sheet": ["tab=percy", tap('.ph-percy .ph-header [aria-label="Call Percy"]')], "call-nokey": ["tab=percy&nokey", tap('.ph-percy .ph-header [aria-label="Call Percy"]')],
  "call-bar-chat": ["chat&idle&call=bar"], "call-bar-percy": ["tab=percy&call=bar"], "call-bar-home": ["home&call=bar"], "call-bar-needs": ["tab=needs&call=bar"], "call-bar-page": ["page=settings&call=bar"], "call-bar-run": ["chat&autorun&call=bar"],
  "call-off": ["tab=percy&offline", tap('.ph-percy .ph-header [aria-label="Call Percy"]')], "call-words": ["tab=percy&page=percy-call&id=m5"], "call-settings": ["tab=percy&page=percy-calls"],
  autos: ["page=automations"], "autos-none": ["page=automations&none"], "auto-away": ["page=automation&id=a2"], project: ["page=project&id=p1&title=Harbour site"], "all-chats": ["page=all-chats"], auto: ["page=automation&id=a1"], search: ["page=search", async (p) => { await p.locator(".ph-find input").fill("launch"); await p.waitForTimeout(700); }],
  connections: ["page=connections"], "connections-none": ["page=connections&none"], "connections-old": ["page=connections&old"], app: ["page=connection&id=linear"], "app-two": ["page=connection&id=supabase"], "app-tools": ["page=connection-tools&id=linear"],
  "app-signin": ["page=connections", tap('[aria-label="Sign in to Google Calendar"]')], "app-waiting": ["page=connections", async (p) => { await p.locator('[aria-label="Sign in to Google Calendar"]').click(); await p.getByText("Open on Home PC").click(); }],
  "app-add": ["page=connections", tap('[aria-label="Add an app"]')], "app-search": ["page=connections", async (p) => { await p.locator('[aria-label="Add an app"]').click(); await p.locator(".ph-add-app input").fill("notes"); await p.waitForTimeout(600); }],
  "app-key": ["page=connections", async (p) => { await p.locator('[aria-label="Add an app"]').click(); await p.locator(".ph-add-app input").fill("notes"); await p.getByText("Notes for teams").click(); }],
  "app-chat": ["chat&idle&appask"], "app-percy": ["tab=percy&offers"],
  settings: ["page=settings"], pcs: ["page=pcs&two"], people: ["page=people&team"], server: ["page=server&id=s1"], files: ["page=files"],
  join: ["join"], words: ["words"],
  "setup-in": ["setup=sign-in"], "setup-ask": ["setup=asking&two"], "setup-off": ["setup=allowed&offline"],
  slash: ["chat&idle", async (p) => { await p.locator(".composer textarea").click(); await p.keyboard.type("/"); await p.setViewportSize({ width: W, height: 560 }); }],
  mcp: ["chat&idle", async (p) => { await p.locator(".composer textarea").click(); await p.keyboard.type("/mcp"); await p.waitForTimeout(300); await p.keyboard.press("Enter"); }],
  pc: ["page=pcs&two", async (p) => { await p.locator(".ph-page .ph-cell, .ph-over button.ph-cell").first().click(); }],
  "bypass-ask": ["chat&idle", async (p) => { await p.locator(".composer textarea").click(); await p.locator('.composer .chip[aria-label^="Permission"]').click(); await p.getByText(/bypass/i).last().click(); await p.locator(".s-agree input").check(); }],
  insets: ["chat&idle", (p) => p.evaluate(() => { document.documentElement.style.setProperty("--safe-area-inset-top", "48px"); document.documentElement.style.setProperty("--safe-area-inset-bottom", "24px"); })],
};
const t0 = Date.now(), b = await chromium.launch({ channel: "chrome" });
async function shoot([name, [q, act]]) {
  const p = await b.newPage({ viewport: { width: W, height: 915 }, deviceScaleFactor: 1, hasTouch: true, locale: "en-GB", isMobile: true, colorScheme: dark ? "dark" : "light" });
  const said = [];
  p.on("console", (m) => /error|not answered/.test(m.type() + m.text()) && said.push(m.text().slice(0, 300)));
  p.on("pageerror", (e) => said.push(`THREW ${e.message}`));
  try {
    await p.goto(`http://127.0.0.1:5311/test/phone-preview/?${q}`);
    await p.waitForSelector("body.shown", { timeout: 8_000 });
    if (act) await act(p), await p.waitForTimeout(450);
    const wide = await p.evaluate(() => document.documentElement.scrollWidth);
    if (wide > W) said.push(`WIDE ${wide}`);
  } catch (e) {
    said.push(`FAILED ${e.message.slice(0, 300)}`);
  }
  await p.screenshot({ path: path.join(dir, `${name}${dark ? "-dark" : ""}.png`) });
  if (said.length) console.log(name, [...new Set(said)].join(" | "));
  await p.close();
  return !said.some((s) => s.startsWith("FAILED"));
}
const todo = Object.entries(SCREENS).filter(([n]) => !only.length || only.includes(n));
if (!(await shoot(todo.shift()))) process.exit(1); // nothing would work
await Promise.all(Array.from({ length: 4 }, async () => { for (let s; (s = todo.shift()); ) await shoot(s); }));
await b.close();
