// The windows of test/e2e/setup-rest.e2e.mjs: the real screens over the real RestOfSetup, between
// two pretend PCs in a temp folder, with a store in memory. Nothing of yours is read or changed.
import { app, BrowserWindow, ipcMain } from "electron";
import fs from "node:fs";
import path from "node:path";
import { MemoryShelf } from "./memory-shelf";
import { encoded, makePc, put, type Pc } from "./rest-pc";

const [out, root] = [process.env.REST_E2E_OUT!, process.env.REST_E2E_ROOT!];
app.setPath("userData", path.join(root, "electron"));
const shelf = new MemoryShelf("Home PC");
const home = makePc(root, "Home PC", shelf);
const here = makePc(root, "This PC", shelf.from("This PC"));
const usual = here.host.place.exists;
here.host.place.exists = (p) => !/Figma/.test(p) && usual(p);
const opened: unknown[] = [];
const signedIn: unknown[] = [];

const skill = (pc: Pc, name: string, body: string) => put(path.join(pc.claude, "skills", name, "SKILL.md"), body);
const servers = (pc: Pc, l: object) => put(pc.host.claudeJson, JSON.stringify({ ...pc.config(), mcpServers: l }));
async function fill() {
  const web = "github.com/me/web";
  const at = home.project(web);
  here.project(web);
  const memory = path.join(home.claude, "projects", encoded(at), "memory");
  put(path.join(memory, "MEMORY.md"), "- [Voice](voice.md)\n");
  put(path.join(memory, "voice.md"), "Short and plain.");
  // Four that both had, older on this PC by now, and one that both changed.
  const both = ["notes", "plan", "release"];
  for (const n of both) skill(home, n, `# ${n}`);
  put(path.join(home.claude, "commands", "ship.md"), "ship it");
  await home.rest.share(true);
  await here.rest.bring((await here.rest.compare()).items.filter((i) => i.kind !== "memory").map((i) => i.id));
  for (const n of both) skill(home, n, `# ${n}\nNewer.`);
  put(path.join(home.claude, "commands", "ship.md"), "ship it, newer");
  skill(home, "reddit-post", "# Reddit post\nShort titles.\n");
  skill(here, "reddit-post", "# Reddit post\nLong titles.\n");
  for (const n of ["a11y", "brand", "captions", "deploy-check", "emails", "figures"]) skill(home, n, `# ${n}`);
  for (const n of ["check", "tidy"]) put(path.join(home.claude, "commands", `${n}.md`), n);
  servers(home, {
    Linear: { type: "http", url: "https://mcp.linear.app/mcp" },
    Notion: { type: "http", url: "https://mcp.notion.com/mcp" },
    Playwright: { command: "npx", args: ["-y", "@playwright/mcp"] },
    Postgres: { command: "npx", args: ["-y", "pg-mcp"], env: { DATABASE_KEY: "sk-proj-example-not-a-real-key-000000000000" } },
    "Figma desktop": { type: "http", url: "http://127.0.0.1:3845/mcp" },
  });
  await home.rest.offerNew();
}
/** The new PC of Figma S4c: nothing of it here, so nothing older either. */
function fresh() {
  for (const d of ["skills", "commands"]) fs.rmSync(path.join(here.claude, d), { recursive: true, force: true });
  fs.rmSync(here.host.dataDir, { recursive: true, force: true });
  here.programs.delete("node");
  here.again();
}

type R = Record<string, (...a: any[]) => unknown>;
for (const m of ["compare", "bring", "keepOff", "different", "choose", "undo", "share"]) ipcMain.handle(`rest:${m}`, (_e, ...a) => (here.rest as unknown as R)[m](...a));
ipcMain.handle("rest:signIn", (_e, ids) => (signedIn.push(ids), { ok: true }));
ipcMain.handle("app:openExternal", (_e, url) => void opened.push(url));
const read = (...p: string[]) => (fs.existsSync(path.join(here.claude, ...p)) ? fs.readFileSync(path.join(here.claude, ...p), "utf8") : null);
Object.assign(globalThis, {
  // (Home PC has this much still to send.)
  t: { opened, signedIn, fresh, sending: (left: number) => shelf.kinds.set("setup-sending", new Map([["Home PC", { value: { v: 1, left, at: new Date().toISOString() }, rev: 1, pc: "Home PC", at: new Date().toISOString() }]])), here: () => ({ config: here.config(), reddit: read("skills", "reddit-post", "SKILL.md"), notes: read("skills", "notes", "SKILL.md") }), off: (s: string) => ((here.host.shelf() as MemoryShelf).now = s as never) },
});
void app.whenReady().then(async () => {
  await fill();
  const win = new BrowserWindow({ width: 560, height: 715, useContentSize: true, resizable: false, titleBarStyle: "hidden", webPreferences: { preload: path.join(out, "preload.cjs"), sandbox: true, contextIsolation: true, additionalArguments: ["--window-kind=welcome"] } });
  ipcMain.on("window:welcomeHeight", (_e, h: number) => win.setContentSize(process.env.REST_E2E_WIDE ? 760 : 560, Math.min(900, Math.round(h))));
  await win.loadFile(path.join(out, "index.html"));
});
