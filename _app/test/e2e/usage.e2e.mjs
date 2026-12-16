// Checks the usage pill under the sidebar in the sandbox, with the real numbers Claude
// Code reports for this account, and its hover card; saves light and dark pictures.
// (Figma: "Codex (for review)" C6, option A.)
//   node test/e2e/usage.e2e.mjs <shots dir>
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = path.resolve(process.argv[2] ?? path.join(root, "test-results"));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

for (const scheme of ["light", "dark"]) {
  const app = await electron.launch({ args: [root], cwd: root, env: launchEnv(), colorScheme: scheme, timeout: 60_000 });
  try {
    const win = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      w.setContentSize(1280, 820);
      w.show();
    });
    // The first reading is asked for a few seconds after start.
    let pill = null;
    for (let i = 0; i < 30 && !pill; i++) {
      pill = await win.evaluate(() => {
        const p = document.querySelector(".usage-pill[aria-label^=\"Claude\"]");
        return p ? { label: p.getAttribute("aria-label"), bars: [...p.querySelectorAll(".usage-fill")].map((f) => f.style.width), logo: !!p.querySelector(".logo-claude") } : null;
      });
      if (!pill) await win.waitForTimeout(1000);
    }
    if (scheme === "light") {
      console.log(JSON.stringify(pill));
      check("a Claude pill shows, with its logo", !!pill?.logo);
      check("two bars: the session and the nearest weekly limit", pill?.bars.length === 2 && pill.bars.every((w) => /^\d+%$/.test(w)), pill?.bars.join(" "));
      check("its label says every limit for screen readers", /Session \d+%/.test(pill?.label ?? "") && /Weekly \d+%/.test(pill?.label ?? ""));
      check("no title over the meters", (await win.locator(".usage-legend").count()) === 0);
      const rows = await win.evaluate(() => [...document.querySelectorAll(".sidebar .usage-pill")].map((p) => { const r = p.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left) }; }));
      check("rows as wide as the sidebar allows, bars 4 px", await win.evaluate(() => [...document.querySelectorAll(".sidebar .usage-pill")].every((p) => p.getBoundingClientRect().width >= 200) && [...document.querySelectorAll(".sidebar .usage-track")].every((t) => Math.round(t.getBoundingClientRect().height) === 4)));
      check("one plan per row, stacked close together", rows.length < 2 || rows.slice(1).every((r, i) => r.top >= rows[i].bottom - 1 && r.top - rows[i].bottom <= 2 && r.left === rows[0].left), JSON.stringify(rows));
      const box = await win.evaluate(() => {
        const a = document.querySelector(".sb-usage").getBoundingClientRect();
        const b = document.querySelector(".sync-status").getBoundingClientRect();
        const s = document.querySelector(".sidebar").getBoundingClientRect();
        return { usageBottom: a.bottom, syncTop: b.top, inside: a.left >= s.left && a.right <= s.right + 0.5, height: Math.round(a.height) };
      });
      check("sits above the sync status, inside the sidebar, and stays small", box.usageBottom <= box.syncTop + 1 && box.inside && box.height <= 64, JSON.stringify(box));
      await win.hover(".usage-pill[aria-label^=\"Claude\"]");
      await win.waitForSelector(".usage-card");
      const card = await win.evaluate(() => [...document.querySelectorAll(".usage-card > div")].map((d) => d.textContent));
      console.log(JSON.stringify(card));
      check("hovering shows every limit with the day it resets", /^Claude/.test(card[0]) && card.slice(1).some((l) => /resets (today|tomorrow|[A-Z][a-z]{2} \d+)/i.test(l)));
      check("each limit with its own bar", (await win.locator(".usage-card .usage-card-meter .usage-fill").count()) >= 2);
      check("the card opens beside the rows, covering neither plan", await win.evaluate(() => { const c = document.querySelector(".usage-card").getBoundingClientRect(); const g = document.querySelector(".sidebar .usage-pills").getBoundingClientRect(); return c.left >= g.right; }));
      await win.screenshot({ path: path.join(out, `usage-hover-${scheme}.png`) });
      await win.mouse.move(700, 300);
      await win.waitForTimeout(400);
      check("the card goes when the pointer leaves", (await win.locator(".usage-card").count()) === 0);
      await win.locator(".usage-pill[aria-label^=\"Claude\"]").focus();
      await win.waitForTimeout(150);
      check("focusing the pill shows the card too, linked for screen readers", (await win.locator(".usage-card").count()) === 1 && (await win.locator(".usage-pill[aria-label^=\"Claude\"]").getAttribute("aria-describedby")) === "usage-card");
      await win.keyboard.press("Escape");
      await win.waitForTimeout(150);
      check("Esc hides it", (await win.locator(".usage-card").count()) === 0);
      await win.locator(".row").first().click();
      await win.hover(".usage-pill[aria-label^=\"Claude\"]");
      await win.waitForSelector(".usage-card");
      await win.keyboard.press("Escape");
      await win.waitForTimeout(150);
      check("Esc hides it when it was opened by pointing, too", (await win.locator(".usage-card").count()) === 0);
      const kept = await win.evaluate(() => window.conversations.chat.usage());
      check("the reading is kept for the next start", !!kept?.meters?.length);
      // Focus mode (Figma B12): one plan per row, stacked, no title; the card lists each limit with its bar.
      await win.mouse.move(700, 300);
      // Wide enough for the meters beside the chat, at the bottom left.
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
      await win.waitForTimeout(300);
      await win.keyboard.press("Control+f");
      await win.waitForSelector(".focus-usage .usage-pill");
      const f = await win.evaluate(() => {
        const box = document.querySelector(".focus-usage").getBoundingClientRect();
        const pills = [...document.querySelectorAll(".focus-usage .usage-pill")].map((p) => p.getBoundingClientRect());
        return { legend: document.querySelectorAll(".focus-usage .usage-legend").length, width: Math.round(box.width), pills: pills.map((r) => ({ top: Math.round(r.top), bottom: Math.round(r.bottom), w: Math.round(r.width), left: Math.round(r.left) })) };
      });
      check("focus mode: no title over the meters", f.legend === 0, JSON.stringify(f));
      check("focus mode: 262 px wide, its bars as long as the card's", f.width === 262, JSON.stringify(f));
      const stackedOk = f.pills.length < 2 || f.pills.slice(1).every((r, i) => r.top >= f.pills[i].bottom - 1 && r.top - f.pills[i].bottom <= 2 && r.left === f.pills[0].left);
      check("focus mode: the plans stack, close together, full width", stackedOk && f.pills.every((r) => r.w >= 256), JSON.stringify(f.pills));
      await win.hover(".focus-usage .usage-pill[aria-label^=\"Claude\"]");
      await win.waitForSelector(".usage-card .usage-card-meter");
      const fc = await win.evaluate(() => ({
        title: document.querySelector(".usage-card-title").textContent,
        rows: [...document.querySelectorAll(".usage-card-meter")].map((m) => ({ name: m.querySelector(".usage-card-row span").textContent, pct: m.querySelector(".pct").textContent, bar: !!m.querySelector(".usage-fill"), reset: m.querySelector(".usage-card-reset")?.textContent ?? "" })),
        beside: (() => { const c = document.querySelector(".usage-card").getBoundingClientRect(); const g = document.querySelector(".focus-usage .usage-pills").getBoundingClientRect(); return c.left >= g.right && Math.abs(c.bottom - g.bottom) <= 1; })(),
      }));
      console.log(JSON.stringify(fc));
      check("focus card: titled with the plan", /^Claude/.test(fc.title), fc.title);
      check("focus card: every limit, its percentage, its own bar and when it resets", fc.rows.length === kept.meters.length && fc.rows.every((r) => /%$|–/.test(r.pct) && r.bar) && fc.rows.some((r) => /^Resets /.test(r.reset)), JSON.stringify(fc.rows));
      check("focus card: names read Current session and Weekly · …", fc.rows.some((r) => r.name === "Current session") && fc.rows.some((r) => /^Weekly · /.test(r.name)), JSON.stringify(fc.rows.map((r) => r.name)));
      check("focus card: beside the rows, so it covers neither plan", fc.beside);
      // Reached with Tab, the meters are as clear as when pointed at.
      await win.mouse.move(700, 300);
      await win.locator(".focus-usage .usage-pill").first().focus();
      await win.waitForTimeout(250);
      check("focus mode: at full strength when a row has the keyboard focus", (await win.evaluate(() => getComputedStyle(document.querySelector(".focus-usage")).opacity)) === "1");
      await win.screenshot({ path: path.join(out, `usage-focus-${scheme}.png`) });
      // Narrower, they shrink to stay clear of the message box; below 1100 px, a strip under the chat.
      // (1120, not 1100: a 1100 px window can give the page 1099 px, the other side of the line.)
      for (const w of [1300, 1200, 1120, 1000]) {
        await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 900), w);
        await win.waitForTimeout(300);
        const clash = await win.evaluate(() => {
          const a = document.querySelector(".focus-usage")?.getBoundingClientRect();
          const b = document.querySelector(".composer")?.getBoundingClientRect();
          return !!a && !!b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        });
        const fixedHere = await win.evaluate(() => getComputedStyle(document.querySelector(".focus-usage")).position === "fixed");
        check(`focus mode at ${w} px: the meters don't cover the message box${w >= 1100 ? ", still at the bottom left" : ""}`, !clash && fixedHere === w >= 1100);
      }
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 820));
      await win.waitForTimeout(300);
      await win.mouse.move(700, 300);
      await win.keyboard.press("Control+f");
      await win.waitForTimeout(300);
    }
    // The sidebar is see-through (Mica), which a screenshot cannot capture; the
    // solid fallback shows the colours as they sit on the real backdrop.
    await win.evaluate(() => document.body.classList.add("solid"));
    await win.waitForTimeout(600);
    const sb = await win.evaluate(() => {
      const r = document.querySelector(".sidebar").getBoundingClientRect();
      return { x: r.left, y: Math.max(0, r.bottom - 200), width: r.width, height: Math.min(200, r.height) };
    });
    await win.screenshot({ path: path.join(out, `usage-${scheme}.png`), clip: sb });
  } finally {
    await app.close();
  }
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
