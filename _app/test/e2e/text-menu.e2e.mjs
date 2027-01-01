// The right-click menu of the app's text fields, in the sandbox, with the system's real
// spellchecker: a misspelled word in the message box gets suggestions, picking one
// replaces the word in the draft itself, Ctrl+Z brings the old word back, a word with
// no suggestions says so, Add to dictionary stops the underline, and Cut, Copy and
// Paste work.   node test/e2e/text-menu.e2e.mjs <shots dir> [--scratch]
// --scratch: an empty profile of its own instead of the sandbox (GitHub's Macs and
// Windows have no sandbox); the message box is then a new chat's, in a picked folder.
// Where the app shows no message box (no Claude Code on the machine), or with --plain, a
// plain text field put in the window stands in: the spellchecker, the menu, the
// replacement and undo are the same; only the app's own draft isn't checked.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratchRun = process.argv.includes("--scratch");
const out = path.resolve(process.argv.slice(2).find((a) => !a.startsWith("--")) ?? path.join(root, "test-results"));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};
let BOX = "textarea[aria-label=Message]";
const mod = process.platform === "darwin" ? "Meta" : "Control";
// A made-up word no dictionary has or can guess at.
const MADE_UP = "zxqvkjwpt";

// (The menu is kept for the test instead of opened: an open menu holds the window until someone closes it.)
let env = launchEnv({ CONVERSATIONS_TEST_TEXT_MENU: "1" });
const scratch = scratchRun ? fs.mkdtempSync(path.join(os.tmpdir(), "conv-text-")) : null;
if (scratch) {
  const dataDir = path.join(scratch, "data");
  fs.mkdirSync(path.join(scratch, ".claude"), { recursive: true });
  fs.mkdirSync(path.join(scratch, "folder"), { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify({ welcomed: true, termsAcceptedAt: new Date().toISOString(), syncAutomatically: false, startAtLogin: false }));
  env = launchEnv({ CONVERSATIONS_TEST_TEXT_MENU: "1", CLAUDE_CONFIG_DIR: path.join(scratch, ".claude"), CLAUDE_SYNC_HOME: path.join(scratch, "sync"), CONVERSATIONS_DATA_DIR: dataDir, CONVERSATIONS_TEST_NO_RELAUNCH: "1" });
}
const app = await electron.launch({ args: [root], cwd: root, env, colorScheme: "light", timeout: 90_000 });
try {
  const win = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setContentSize(1440, 900);
    w.show();
    w.focus();
  });
  await win.waitForTimeout(scratch ? 4000 : 2500);
  if (scratch) {
    // No chats yet: a new one in a picked folder (the picker is replaced) has the message box.
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, path.join(scratch, "folder"));
    await win.evaluate(() => window.dispatchEvent(new Event("app:focus-search")));
    await win.keyboard.type("folder", { delay: 20 });
    await win.waitForTimeout(500);
    const row = await win.evaluate(() => [...document.querySelectorAll(".palette-row")].findIndex((b) => /Open a folder/.test(b.textContent)));
    if (row >= 0) await win.locator(".palette-row").nth(row).click();
  } else await win.evaluate(() => document.querySelector(".row")?.click());
  await win.waitForTimeout(1200);
  const hasBox = !process.argv.includes("--plain") && (await win.waitForSelector(`${BOX}:not([disabled])`, { timeout: 15_000 }).then(() => true, () => false));
  if (!hasBox) {
    console.log("(no message box here: a plain text field in the window stands in)");
    await win.keyboard.press("Escape");
    await win.evaluate(() => {
      const t = document.createElement("textarea");
      t.id = "text-menu-stand-in";
      t.rows = 1;
      t.style.cssText = "position:fixed;left:400px;top:600px;width:640px;z-index:2147483647;font:16px/24px sans-serif;padding:8px;border:1px solid #888;background:#fff;color:#000;resize:none";
      document.body.appendChild(t);
    });
    BOX = "#text-menu-stand-in";
  }
  console.log(`(spellchecker languages: ${(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.session.getSpellCheckerLanguages())).join(", ") || "the system's own"})`);

  /** Where `word` sits in the message box, in window pixels (the box holds one line here). */
  const placeOf = (word) =>
    win.evaluate(
      ({ sel, word }) => {
        const box = document.querySelector(sel);
        const cs = getComputedStyle(box);
        const ctx = document.createElement("canvas").getContext("2d");
        ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const at = box.value.indexOf(word);
        const r = box.getBoundingClientRect();
        const x = r.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft) + ctx.measureText(box.value.slice(0, at)).width + ctx.measureText(word).width / 2;
        const y = r.top + parseFloat(cs.borderTopWidth) + parseFloat(cs.paddingTop) + parseFloat(cs.lineHeight) / 2;
        return { x, y };
      },
      { sel: BOX, word },
    );

  /** Right-clicks at a place and gives the rows of the menu the app made, or null when it made none. */
  const menuAt = async ({ x, y }) => {
    await app.evaluate(() => void delete globalThis.conversationsTextMenu);
    await win.mouse.click(x, y, { button: "right" });
    for (let i = 0; i < 20; i++) {
      const rows = await app.evaluate(() => globalThis.conversationsTextMenu?.items.map((i) => ({ label: i.type === "separator" ? "-" : i.label, enabled: i.enabled })) ?? null);
      if (rows) return rows;
      await win.waitForTimeout(100);
    }
    return null;
  };
  const menuOn = async (word) => menuAt(await placeOf(word));
  /** Chooses a row of that menu, as a click on it does. */
  const choose = (label) =>
    app.evaluate(({ BrowserWindow }, label) => {
      const w = BrowserWindow.getAllWindows()[0];
      const item = globalThis.conversationsTextMenu.items.find((i) => i.label === label);
      item.click({}, w, w.webContents);
    }, label);
  const value = () => win.inputValue(BOX);
  /** The spellchecker marks a word a moment after it's typed: asks until the menu knows the word is wrong. */
  const menuOnceMarked = async (word) => {
    let rows = null;
    for (let i = 0; i < 20; i++) {
      rows = await menuOn(word);
      if (rows?.some((r) => r.label === "Add to dictionary")) return rows;
      await win.waitForTimeout(500);
    }
    return rows;
  };

  // A misspelled word, typed as a person types it.
  await win.click(BOX);
  await win.keyboard.type("I will recieve it ", { delay: 30 });
  const rows = await menuOnceMarked("recieve");
  const labels = rows?.map((r) => r.label) ?? [];
  check("right-clicking a misspelled word opens a menu", !!rows, labels.join(" | "));
  const offered = labels.slice(0, labels.indexOf("-"));
  check("it offers the correction", offered.includes("receive"), offered.join(", "));
  check("and Add to dictionary, then Undo, Cut, Copy, Paste and Select all", ["Add to dictionary", "Undo", "Redo", "Cut", "Copy", "Paste", "Select all"].every((l) => labels.includes(l)));
  await win.screenshot({ path: path.join(out, "text-menu-misspelled.png") });

  await choose("receive");
  await win.waitForTimeout(300);
  check("picking it replaces the word", (await value()) === "I will receive it ", JSON.stringify(await value()));
  // The draft the app keeps (what Send sends) has it too: typing goes on from the corrected text...
  await win.keyboard.press("End");
  await win.keyboard.type("now", { delay: 30 });
  check("typing carries on from the corrected text", (await value()) === "I will receive it now", JSON.stringify(await value()));
  // ...and another chat and back brings the corrected draft.
  const other = await win.evaluate(() => {
    const all = [...document.querySelectorAll(".row")];
    if (all.length < 2) return false;
    all[1].click();
    return true;
  });
  if (other) {
    await win.waitForTimeout(1000);
    await win.evaluate(() => document.querySelector(".row")?.click());
    await win.waitForTimeout(1000);
    check("the saved draft holds the corrected word", (await value()) === "I will receive it now", JSON.stringify(await value()));
  } else console.log("SKIP  the saved draft (needs two chats)");

  // Undo: a fresh word, replaced, then Ctrl+Z.
  await win.fill(BOX, "");
  await win.click(BOX);
  await win.keyboard.type("a seperate thing ", { delay: 30 });
  const rows2 = await menuOnceMarked("seperate");
  check("a second word gets its own suggestions", !!rows2?.some((r) => r.label === "separate"), rows2?.slice(0, 3).map((r) => r.label).join(", "));
  await choose("separate");
  await win.waitForTimeout(300);
  check("it is replaced", (await value()) === "a separate thing ", JSON.stringify(await value()));
  await win.keyboard.press(`${mod}+z`);
  await win.waitForTimeout(300);
  check("Ctrl+Z brings the old word back", (await value()) === "a seperate thing ", JSON.stringify(await value()));
  await win.keyboard.press(process.platform === "darwin" ? "Meta+Shift+z" : "Control+y");
  await win.waitForTimeout(300);
  check("and redo puts the correction back", (await value()) === "a separate thing ", JSON.stringify(await value()));
  // The menu's own Undo row does the same.
  const rows3 = await menuOn("thing");
  check("a word spelled right has the editing rows only", rows3?.[0]?.label === "Undo" && rows3[0].enabled, rows3?.map((r) => r.label).join(" | "));
  await choose("Undo");
  await win.waitForTimeout(300);
  check("the menu's Undo works", (await value()) === "a seperate thing ", JSON.stringify(await value()));

  // No suggestions: the menu says so.
  await win.fill(BOX, "");
  await win.click(BOX);
  await win.keyboard.type(`${MADE_UP} here `, { delay: 30 });
  const rows4 = await menuOnceMarked(MADE_UP);
  check("a word with no suggestions says so", rows4?.[0]?.label === "No spelling suggestions" && rows4[0].enabled === false, rows4?.slice(0, 3).map((r) => `${r.label}${r.enabled ? "" : " (greyed)"}`).join(", "));
  await win.screenshot({ path: path.join(out, "text-menu-none.png") });

  // Add to dictionary: the word is no longer marked. (Taken out again at the end: it is the PC's own dictionary.)
  try {
    await choose("Add to dictionary");
    let after = null;
    for (let i = 0; i < 10; i++) {
      await win.waitForTimeout(500);
      // (Typed again: a word already on the page is checked anew when the text changes.)
      await win.fill(BOX, "");
      await win.click(BOX);
      await win.keyboard.type(`${MADE_UP} here `, { delay: 30 });
      await win.waitForTimeout(1200);
      after = await menuOn(MADE_UP);
      if (after && !after.some((r) => r.label === "Add to dictionary")) break;
    }
    check("Add to dictionary stops the word being marked", !!after && !after.some((r) => r.label === "Add to dictionary"), after?.map((r) => r.label).join(" | "));
  } finally {
    const gone = await app.evaluate(({ BrowserWindow }, word) => BrowserWindow.getAllWindows()[0].webContents.session.removeWordFromSpellCheckerDictionary(word), MADE_UP);
    console.log(`(the made-up word is out of the dictionary again: ${gone})`);
  }

  // Cut, Copy, Paste and Select all.
  await app.evaluate(({ clipboard }) => clipboard.writeText(""));
  await win.fill(BOX, "");
  await win.click(BOX);
  await win.keyboard.type("copy these words", { delay: 20 });
  const rows5 = await menuOn("these");
  check("Cut and Copy are greyed with nothing selected", rows5?.find((r) => r.label === "Cut")?.enabled === false && rows5?.find((r) => r.label === "Copy")?.enabled === false);
  await choose("Select all");
  await win.waitForTimeout(200);
  const rows6 = await menuOn("these");
  check("Select all selects the text, and Copy is offered", rows6?.find((r) => r.label === "Copy")?.enabled === true);
  await choose("Copy");
  await win.waitForTimeout(300);
  check("Copy puts it on the clipboard", (await app.evaluate(({ clipboard }) => clipboard.readText())) === "copy these words");
  await menuOn("these");
  await choose("Cut");
  await win.waitForTimeout(300);
  check("Cut empties the box", (await value()) === "", JSON.stringify(await value()));
  const box = await win.evaluate((sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return { x: r.left + 40, y: r.top + r.height / 2 };
  }, BOX);
  const rows7 = await menuAt(box);
  check("an empty box still has a menu, with Paste", rows7?.find((r) => r.label === "Paste")?.enabled === true, rows7?.map((r) => r.label).join(" | "));
  await choose("Paste");
  await win.waitForTimeout(300);
  check("Paste puts it back", (await value()) === "copy these words", JSON.stringify(await value()));
  await win.fill(BOX, "");

  // Outside a text field the app makes no menu of its own.
  const none = await menuAt({ x: 900, y: 300 });
  check("no text menu outside a text field", none === null, none?.map((r) => r.label).join(" | "));
} finally {
  await app.close();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
