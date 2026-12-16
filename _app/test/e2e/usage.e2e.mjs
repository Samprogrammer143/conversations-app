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
      check("the legend reads Usage · Session · Weekly", (await win.locator(".usage-legend").textContent()) === "Usage · Session · Weekly");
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
      check("hovering shows every limit with the day it resets", card[0] === "Claude" && card.slice(1).some((l) => /resets (today|tomorrow|[A-Z][a-z]{2} \d+)/.test(l)));
      check("one line, the nearest to its limit, is bold", (await win.locator(".usage-card-line.strong").count()) === 1);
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
