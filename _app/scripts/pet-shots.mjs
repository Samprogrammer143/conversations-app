// Plays Percy's demo in the real app (in the sandbox) and captures every state from the screen
// itself, cropped to his window. Checks that he shows each state, and never takes the keyboard.
//   node scripts/pet-shots.mjs <folder for the pictures> [ms for each state] [small|medium|large]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv, sandboxEnv } from "./dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.resolve(process.argv[2]);
const ms = Number(process.argv[3]) || 2600;
fs.mkdirSync(out, { recursive: true });
const petFile = path.join(sandboxEnv.CONVERSATIONS_DATA_DIR, "percy", "settings.json");
const saved = fs.existsSync(petFile) ? fs.readFileSync(petFile) : null;
fs.mkdirSync(path.dirname(petFile), { recursive: true });
if (process.argv[4]) fs.writeFileSync(petFile, JSON.stringify({ size: process.argv[4] }));

const EXPECT = {
  "needs-approval": "needs-you", "needs-answer": "needs-you", error: "error", "signed-out": "error", handoff: "handoff", limit: "limit", finished: "finished", "agents-3": "agents", "agents-8": "agents",
  working: "typing", reading: "reading", running: "running", browsing: "browsing", tired: "typing", syncing: "syncing", offline: "offline", update: "update", asleep: "sleep",
};
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};
const app = await electron.launch({ args: [root, "--hidden", `--percy-demo=${ms}`], cwd: root, env: launchEnv(), timeout: 60_000 });
try {
  const find = () => app.windows().find((w) => w.url().includes("/pet/index.html"));
  for (let i = 0; i < 100 && !find(); i++) await new Promise((r) => setTimeout(r, 100));
  const page = find();
  if (!page) throw new Error("Percy's window never came");
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const look = (file) =>
    app.evaluate(
      async ({ BrowserWindow, desktopCapturer, screen }, { file }) => {
        const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("/pet/index.html"));
        if (!w) return null;
        const b = w.getBounds();
        const d = screen.getDisplayMatching(b);
        const size = { width: Math.round(d.bounds.width * d.scaleFactor), height: Math.round(d.bounds.height * d.scaleFactor) };
        if (file) {
          const all = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size });
          const s = all.find((x) => x.display_id === String(d.id)) ?? all[0];
          const px = d.scaleFactor;
          const crop = { x: Math.max(0, Math.round((b.x - d.bounds.x) * px)), y: Math.round((b.y - d.bounds.y) * px), width: Math.round(b.width * px), height: Math.round((b.height + 14) * px) };
          crop.width = Math.min(crop.width, size.width - crop.x);
          crop.height = Math.min(crop.height, size.height - crop.y);
          process.getBuiltinModule("node:fs").writeFileSync(file, s.thumbnail.crop(crop).toPNG());
        }
        return { title: w.getTitle().split(" · ")[1] ?? "", focused: w.isFocused(), top: w.isAlwaysOnTop(), bounds: b, ground: d.workArea.y + d.workArea.height, scale: d.scaleFactor };
      },
      { file },
    );
  const seen = new Set();
  let last = "";
  for (;;) {
    const now = await look(null).catch(() => null);
    if (!now) break;
    if (now.title && now.title !== last) {
      last = now.title;
      await page.waitForTimeout(Math.min(1500, ms * 0.55));
      const pose = await page.evaluate(() => document.body.dataset.pose).catch(() => "?");
      const at = await look(path.join(out, `${last}.png`));
      seen.add(last);
      if (EXPECT[last]) check(`${last}: shows "${EXPECT[last]}"`, pose === EXPECT[last], pose);
      check(`${last}: on top, never focused`, !!at && at.top && !at.focused);
      if (EXPECT[last]) check(`${last}: stands on the taskbar's edge`, at?.bounds.y + at?.bounds.height === at?.ground, JSON.stringify(at?.bounds));
      if (last === "idle") for (let i = 0; i < 3; i++) (await page.waitForTimeout(ms * 0.6), await look(path.join(out, `idle-${i + 1}.png`)));
    }
    await new Promise((r) => setTimeout(r, 60));
  }
  check("every state was played", Object.keys(EXPECT).every((k) => seen.has(k)), `${seen.size} steps`);
  check("no errors in his page", !errors.length, errors.join("; "));
  for (let i = 0; i < 30 && find() && !find().isClosed(); i++) await new Promise((r) => setTimeout(r, 100));
  check("his window is gone after the demo (he is off)", !find() || find().isClosed());
} finally {
  await app.close();
  if (saved) fs.writeFileSync(petFile, saved);
  else fs.rmSync(petFile, { force: true });
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
