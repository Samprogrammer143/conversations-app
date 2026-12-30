// Windows, from _app after building. Only synthetic profiles and local histories.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { _electron as electron } from "playwright";

if (process.platform !== "win32") throw new Error("This test uses a Windows Store profile");
const base = path.resolve("test-results");
fs.mkdirSync(base, { recursive: true });
const imported = "27edf866-c6ea-8b98-a51e-01d9514b9615";
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  !/^(CONVERSATIONS_|CLAUDE|PIGEON_|ANTHROPIC_|CODEX_|OneDrive|PATH$|PROGRAMFILES$|LOCALAPPDATA$|APPDATA$|USERPROFILE$|HOME$)/i.test(k)));

async function profile(firstRun, exercise) {
  const home = fs.mkdtempSync(path.join(base, "migration-"));
  const p = (...parts) => path.join(home, ...parts);
  for (const folder of ["work/Library", "app", "data", "local", "roaming", "sync", "claude", "codex", "temp", ".t3/userdata"]) {
    fs.mkdirSync(p(folder), { recursive: true });
  }
  const logs = p(".gemini/antigravity-cli/brain/example/.system_generated/logs");
  fs.mkdirSync(logs, { recursive: true });
  const when = "2026-12-21T10:00:00Z";
  const content = "<USER_REQUEST>Show the library documentation</USER_REQUEST><ADDITIONAL_METADATA>" +
    JSON.stringify({ cwd: p("work/Library") }) + "</ADDITIONAL_METADATA>";
  fs.writeFileSync(path.join(logs, "transcript_full.jsonl"), [
    { source: "USER_EXPLICIT", created_at: when, content },
    { source: "MODEL", type: "PLANNER_RESPONSE", content: "The library is open.", model: "gemini-3" },
  ].map((x) => JSON.stringify(x)).join("\n"));
  const db = new DatabaseSync(p(".t3/userdata/state.sqlite"));
  db.exec(`CREATE TABLE projection_threads(thread_id,title,project_id);
    CREATE TABLE projection_projects(project_id,workspace_root);
    CREATE TABLE projection_thread_messages(thread_id,role,text,created_at);
    INSERT INTO projection_threads VALUES('t','T3 Sample','p');
    INSERT INTO projection_thread_messages VALUES('t','user','Not selected','2026-12-21T10:00:00Z')`);
  db.prepare("INSERT INTO projection_projects VALUES (?,?)").run("p", p("work/Library").toLowerCase());
  db.close();
  fs.writeFileSync(p("selected.md"), "## User\nAnother question\n## Assistant\nAnswer");
  fs.writeFileSync(p("data/settings.json"), JSON.stringify({ welcomed: true, syncAutomatically: false, storeSetupDone: true }));
  if (!firstRun) {
    const quiet = "other";
    fs.mkdirSync(p("sync-other"));
    fs.writeFileSync(p("data/workspaces.json"), JSON.stringify({
      current: "main", disconnected: [quiet], extra: [{ id: quiet, name: "Other", remote: p("offline.git") }],
    }));
    fs.writeFileSync(p("sync-other/private.json"), JSON.stringify({ chats: { [imported]: {} } }));
  }
  const env = {
    ...clean, USERPROFILE: home, HOME: home, APPDATA: p("roaming"), LOCALAPPDATA: p("local"), TEMP: p("temp"), TMP: p("temp"),
    PATH: path.join(process.env.SystemRoot, "System32"), ProgramFiles: p("pf"), PIGEON_TEST_PROGRAM_FILES: p("pf"),
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: p("gitconfig"), GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never",
    PIGEON_TEST_GITHUB: "http://127.0.0.1:9", PIGEON_TEST_MANAGER: "!exit 1",
    CLAUDE_SYNC_DISABLE: "1", CONVERSATIONS_TEST_NO_RELAUNCH: "1", CONVERSATIONS_RELAY_URL: "http://127.0.0.1:9",
    ...(firstRun ? {
      PIGEON_STORE_WORKER: "1", PIGEON_STORE_HOME: p("store"),
    } : {
      CODEX_HOME: p("codex"), CLAUDE_CONFIG_DIR: p("claude"), CLAUDE_SYNC_HOME: p("sync"),
      CONVERSATIONS_DATA_DIR: p("data"), CONVERSATIONS_APP_HOME: p("app"),
    }),
  };
  const app = await electron.launch({ args: [".", "--user-data-dir=" + p("electron")], cwd: process.cwd(), env, timeout: 20000 });
  try {
    const win = await app.firstWindow();
    win.setDefaultTimeout(30000);
    const transcripts = () => fs.readdirSync(home, { recursive: true }).filter((f) => f.endsWith(".jsonl") && f.includes("projects"));
    await exercise({ win, app, transcripts, p });
  } finally {
    // The Store welcome may transition to the tray just as the last assertion
    // finishes. Exit the disposable instance explicitly in either state.
    const child = app.process();
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      const timer = setTimeout(() => child.kill(), 10000);
      void app.close().catch(() => {});
      await exited;
      clearTimeout(timer);
    }
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 6 });
  }
}

await profile(true, async ({ win, transcripts }) => {
  await win.waitForSelector(".welcome-window h1");
  // Skip installers. Use the same IPC call as Continue.
  await win.evaluate(() => window.conversations.setup.next());
  const ant = win.getByRole("switch", { name: "From Antigravity" });
  assert.equal(await ant.getAttribute("aria-checked"), "false");
  assert.ok(await win.getByRole("button", { name: "Bring in chats" }).isDisabled());
  await ant.click();
  await win.getByRole("switch", { name: "Bring in Library" }).waitFor();
  await win.getByRole("button", { name: "Bring in 1 chat" }).click();
  await ant.waitFor({ state: "hidden" });
  assert.deepEqual(transcripts().map((f) => path.basename(f)), [imported + ".jsonl"]);
  console.log("PASS First run imports only the chosen source");
});

await profile(false, async ({ win, app, transcripts, p }) => {
  const open = async () => {
    await win.locator('[aria-label="Add a project"]').first().click();
    await win.getByRole("menuitem").filter({ hasText: "Bring in earlier chats" }).click();
  };
  const modal = win.getByRole("dialog").filter({ has: win.locator("#import-chats-title") });
  const ant = modal.getByRole("switch", { name: "From Antigravity" });
  const copy = async () => {
    await modal.getByRole("button", { name: "Import 1 chat" }).click();
    await modal.waitFor({ state: "hidden" });
  };
  const preview = () => win.evaluate(() => window.conversations.workspace.importPlan("main"));
  assert.equal((await preview()).others?.antigravity, undefined);
  fs.writeFileSync(p("sync-other/private.json"), "broken");
  await assert.rejects(preview(), /private chat list/i);
  fs.writeFileSync(p("sync-other/private.json"), JSON.stringify({ chats: {} }));
  console.log("PASS Cross-workspace privacy and unreadable privacy files");
  await open();
  await modal.getByRole("heading", { name: "Bring earlier chats into Main" }).waitFor().catch(async (err) => {
    console.log("Import states", {
      dialog: await modal.count(),
      loading: await modal.getByRole("status").count(),
      error: await modal.getByRole("alert").count(),
      switches: await modal.getByRole("switch").count(),
    });
    throw err;
  });
  await ant.waitFor();
  assert.equal(await modal.getByRole("switch").count(), 2);
  assert.ok(await modal.getByRole("button", { name: "Choose what to bring" }).isDisabled());
  await ant.click();
  const t3 = modal.getByRole("switch", { name: "From T3 Code" });
  await t3.click();
  const project = modal.getByRole("checkbox");
  assert.equal(await project.count(), 1);
  await project.uncheck();
  await ant.click();
  assert.equal(await project.isChecked(), false);
  await ant.click();
  await t3.click();
  await project.check();
  console.log("PASS Unchecking a project survives changes in source and path case");
  await copy();
  await win.waitForSelector(`[data-id="${imported}"]`);
  assert.equal(transcripts().length, 1);
  console.log("PASS Projects lists the imported chat and leaves T3 out");
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, p("selected.md"));
  await open();
  await modal.getByRole("button", { name: /Choose files/ }).click();
  await modal.getByRole("switch", { name: "From Exported files" }).click();
  assert.equal(await ant.count(), 0);
  await copy();
  assert.equal(transcripts().length, 2);
  console.log("PASS Rescan omits the imported chat and accepts the selected export");
});
