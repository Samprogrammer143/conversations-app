// Percy, the desktop pet, in the real app: off until switched on, on the taskbar, what he shows,
// clicks, the menu, being picked up, hiding, and crashes that leave the app alone. What chats do is
// told through the note another workspace's copy would write; one short real Haiku chat checks the
// app's own events. Windows' full screen and Do Not Disturb are stood in for (a file), but first
// the real reading is compared with one made here. Windows only.
//   node test/e2e/pet.e2e.mjs <scratch folder> [shots dir] [--no-chat]
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { collectE2eTranscripts, launchEnv, sandboxEnv } from "../../scripts/dev-sandbox.mjs";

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
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const windowsFile = path.join(scratch, "windows-state.txt");
const windowsSays = (s) => fs.writeFileSync(windowsFile, s);
windowsSays("5 0 1");
const NOTHING = { chats: [], usage: [], syncingSince: null, offline: false, update: false };
const tell = (facts, more = {}) => fs.writeFileSync(path.join(dir, "ws-e2e.json"), JSON.stringify({ pid: process.pid, since: Date.now() + 1e9, at: Date.now(), facts: { ...NOTHING, ...facts }, ...more }));
const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const chat = (id, company, o) => ({ id, ws: "main", company, ...o });

const NATIVE = `Add-Type 'using System;using System.Runtime.InteropServices;public static class N{[StructLayout(LayoutKind.Sequential)]public struct P{public int x,y;}
[DllImport("user32.dll")]public static extern IntPtr WindowFromPoint(P p);[DllImport("user32.dll")]public static extern IntPtr GetAncestor(IntPtr h,uint f);[DllImport("user32.dll",EntryPoint="GetWindowLongPtrW")]public static extern IntPtr Style(IntPtr h,int i);
[DllImport("user32.dll")]public static extern bool GetWindowDisplayAffinity(IntPtr h,out uint a);[DllImport("user32.dll")]public static extern bool SetProcessDPIAware();[DllImport("shell32.dll")]public static extern int SHQueryUserNotificationState(out int s);
[DllImport("ntdll.dll")]public static extern int NtQueryWnfStateData(ref ulong n,IntPtr t,IntPtr s,out uint c,byte[] b,ref uint z);
[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern IntPtr FindWindow(string c,string t);[DllImport("user32.dll")]public static extern IntPtr GetWindow(IntPtr h,uint c);[DllImport("user32.dll")]public static extern bool SetWindowPos(IntPtr h,IntPtr a,int x,int y,int w,int d,uint f);
public static int Above(long a,IntPtr b){for(var h=GetWindow(b,3);h!=IntPtr.Zero;h=GetWindow(h,3))if(h.ToInt64()==a)return 1;return 0;}
public static long At(int x,int y){var p=new P();p.x=x;p.y=y;return GetAncestor(WindowFromPoint(p),2).ToInt64();}}';[void][N]::SetProcessDPIAware();`;
const native = (script) => {
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(NATIVE + script, "utf16le").toString("base64")], { encoding: "utf8", windowsHide: true });
  return r.stdout.trim().split(/\s+/);
};

const start = (env = {}) => electron.launch({ args: [root], cwd: root, env: launchEnv(env), colorScheme: "light", timeout: 60_000 });
const petPage = (app) => app.windows().find((w) => !w.isClosed() && w.url().endsWith("/pet/index.html") && w !== app.menu);

// ---------------------------------------------------------------- with Windows' real answers
{
  const app = await start();
  try {
    const win = await app.firstWindow();
    const info = await until(() => win.evaluate(() => window.conversations.pet.get()));
    check("off until you switch him on, with everything private", info && !info.settings.on && !info.settings.names && !info.settings.shares && !info.settings.sounds, info?.settings);
    check("no window of his while he is off", !petPage(app));
    const [state, , dnd] = native(`$s=0;$null=[N]::SHQueryUserNotificationState([ref]$s);$s;[uint64]$n=0xD83063EA3BF1C75;$b=New-Object byte[] 8;[uint32]$z=8;[uint32]$c=0;[N]::NtQueryWnfStateData([ref]$n,[IntPtr]::Zero,[IntPtr]::Zero,[ref]$c,$b,[ref]$z);$b[0]`);
    const want = state !== "5" ? "fullscreen" : null;
    await win.evaluate(() => window.conversations.pet.set({ on: true }));
    const got = await until(async () => {
      const i = await win.evaluate(() => window.conversations.pet.get());
      return want ? i.hidden === want && i : petPage(app) && i;
    });
    check(`reads full screen as Windows has it now (${want ?? "no"}), and stays in Do Not Disturb`, !!got && got.hidden === want, { state, dnd });
    if (want) check("and keeps out of sight for it", !petPage(app));
    else {
      const at = () =>
        app.evaluate(({ BrowserWindow, screen }) => {
          const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith("/pet/index.html"));
          if (!w) return null;
          const b = w.getBounds();
          const d = screen.getDisplayMatching(b);
          return { feet: b.y + b.height, middle: b.x + b.width / 2, edge: d.workArea.y + d.workArea.height, bottom: d.bounds.y + d.bounds.height, handle: Number(w.getNativeWindowHandle().readBigUInt64LE()) };
        });
      const p = await until(async () => {
        const a = await at();
        return a && a.feet > a.edge && a;
      });
      check("small, he stands in the real taskbar", !!p && p.feet === p.bottom - 3, p ?? (await at()));
      if (p) {
        const things = native(`Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes;$s=[Windows.Automation.AutomationElement];$t=$s::FromHandle([N]::FindWindow('Shell_TrayWnd',$null));$t.FindAll('Descendants',(New-Object Windows.Automation.PropertyCondition($s::ControlTypeProperty,[Windows.Automation.ControlType]::Button)))|%{$r=$_.Current.BoundingRectangle;if(!$r.IsEmpty){"$([int]$r.Left),$([int]$r.Right)"}}`).map((x) => x.split(",").map(Number));
        const scale = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor);
        check("beside its buttons, not on them", things.length > 3 && things.every(([l, r]) => r <= (p.middle - 55) * scale || l >= (p.middle + 55) * scale), { middle: p.middle * scale, things: things.length });
        // As a click on the taskbar does: it comes to the front of him.
        const above = native(`$t=[N]::FindWindow('Shell_TrayWnd',$null);$null=[N]::SetWindowPos($t,[IntPtr](-1),0,0,0,0,0x13);Start-Sleep -Milliseconds 1500;[N]::Above(${p.handle},$t);1..12|%{$null=[N]::SetWindowPos($t,[IntPtr](-1),0,0,0,0,0x13);$w=[Diagnostics.Stopwatch]::StartNew();while(-not [int][N]::Above(${p.handle},$t) -and $w.ElapsedMilliseconds -lt 3000){};[int]$w.Elapsed.TotalMilliseconds;Start-Sleep -Milliseconds 150}`);
        const covered = above.slice(1).map(Number);
        check("the taskbar in front of him: he is on top again before it shows", above[0] === "1" && covered.length === 12 && Math.max(...covered) < 60, above);
      }
    }
    await win.evaluate(() => window.conversations.pet.set({ on: false }));
  } finally {
    await app.close();
  }
}

// ---------------------------------------------------------------- everything else
const app = await start({ PIGEON_TEST_WINDOWS_STATE: windowsFile });
try {
  const win = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1200, 800));
  const find = () => until(() => petPage(app));
  const pose = () => petPage(app)?.evaluate(() => document.body.dataset.pose);
  const shows = (p, ms) => until(async () => (await pose()) === p, ms);
  const petInfo = () =>
    app.evaluate(({ BrowserWindow, screen }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith("/pet/index.html") && x.getBounds().width > 300);
      if (!w) return null;
      const b = w.getBounds();
      const d = screen.getDisplayMatching(b);
      return { b, scale: d.scaleFactor, floor: d.workArea.y + d.workArea.height, focused: w.isFocused(), handle: Number(w.getNativeWindowHandle().readBigUInt64LE()) };
    });
  /** The middle of an inked spot of what is drawn now, in the page. */
  const onHim = () =>
    petPage(app).evaluate(() => {
      const c = document.getElementById("stage");
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      const r = c.getBoundingClientRect();
      const px = c.width / 80;
      for (let y = 34; y < 44; y++) for (let x = 30; x < 50; x++) if ([0, 1, 2, 3].every((k) => d[(Math.round((y + (k > 1 ? 1 : 0) + 0.5) * px) * c.width + Math.round((x + (k % 2) + 0.5) * px)) * 4 + 3] > 200)) return { x: r.left + ((x + 1) * r.width) / 80, y: r.top + ((y + 1) * r.height) / 48 };
      return null;
    });
  // (The app asks where the real cursor is: here it is where the pretend one is.)
  const mouse = (type, p, o = {}) =>
    app.evaluate(
      ({ BrowserWindow, screen }, { type, p, o }) => {
        const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith("/pet/index.html") && x.getBounds().width > 300);
        const b = w.getBounds();
        const at = { x: b.x + Math.round(p.x), y: b.y + Math.round(p.y) };
        screen.getCursorScreenPoint = () => at;
        if (type) w.webContents.sendInputEvent({ type, x: Math.round(p.x), y: Math.round(p.y), globalX: b.x + Math.round(p.x), globalY: b.y + Math.round(p.y), button: "left", clickCount: 1, ...o });
      },
      { type, p, o },
    );

  // Settings: the page itself, and switching him on there.
  await win.evaluate(() => window.conversations.app.showSettings("percy/taskbar"));
  const settings = await until(() => app.windows().find((w) => w.url().includes("#/settings")));
  const toggle = settings.getByRole("switch", { name: "Show Percy" });
  await toggle.waitFor();
  check("Settings has his page, all he shows on, the private things off", (await settings.locator('[role="switch"][aria-checked="true"]').count()) === 8 && (await settings.locator('[role="switch"]').count()) === 12);
  await sleep(300);
  await settings.screenshot({ path: path.join(out, "percy-settings.png") });
  await toggle.click();
  check("he comes when switched on", !!(await find()) && !!(await until(petInfo)));
  await until(async () => (await pose()) !== undefined);
  const p0 = await petInfo();
  check("stands on the taskbar's edge, without the keyboard", p0.b.y + p0.b.height === p0.floor && !p0.focused, p0);

  tell({ chats: [chat(B, "codex", { needs: { kind: "question", at: 2000 } }), chat(A, "claude", { needs: { kind: "approval", at: 1000 } })] });
  check("something needs you: he waves his sign", !!(await shows("needs-you")));

  // Clicks go through everywhere but on him.
  const spot = await onHim();
  const at = (p) => `${Math.round((p0.b.x + p.x) * p0.scale)} ${Math.round((p0.b.y + p.y) * p0.scale)}`;
  const probe = () => native(`[N]::At(${at(spot).replace(" ", ",")});[N]::At(${at({ x: 12, y: p0.b.height - 12 }).replace(" ", ",")});[N]::Style([IntPtr]${p0.handle},-20).ToInt64();$a=[uint32]0;$null=[N]::GetWindowDisplayAffinity([IntPtr]${p0.handle},[ref]$a);$a`);
  const [away, corner, style, affinity] = probe();
  check("the cursor elsewhere: a click there reaches what is under him", Number(away) !== p0.handle && Number(corner) !== p0.handle);
  check("his window can't take the keyboard, and is on top", (Number(style) & 0x08000000) !== 0 && (Number(style) & 8) !== 0, Number(style).toString(16));
  check("left out of screenshots and screen shares", affinity === "17", affinity);
  await mouse("mouseMove", spot);
  const line = petPage(app).locator("#line.on");
  await line.waitFor({ timeout: 4000 }).catch(() => {});
  check("the cursor on him: one short line", (await line.textContent().catch(() => "")) === "Claude needs your approval", await line.textContent().catch(() => ""));
  await petPage(app).screenshot({ path: path.join(out, "percy-line.png"), omitBackground: true });
  await petPage(app).emulateMedia({ colorScheme: "dark" });
  await sleep(150);
  await petPage(app).screenshot({ path: path.join(out, "percy-line-dark.png"), omitBackground: true });
  await petPage(app).emulateMedia({ colorScheme: "light" });
  check("and a click lands on him", Number(probe()[0]) === p0.handle);
  await mouse(null, { x: 200, y: -300 });
  check("the cursor gone without a word: the line goes, and clicks go through again", !!(await until(async () => !(await line.count()))) && !!(await until(() => Number(probe()[0]) !== p0.handle, 4000)));
  await mouse("mouseMove", spot);

  // Each click opens the next chat that needs you, oldest first.
  await win.evaluate(() => {
    window.__opened = [];
    window.conversations.on("open-conversation", (id) => window.__opened.push(id));
  });
  for (let i = 0; i < 3; i++) {
    await mouse("mouseDown", spot);
    await mouse("mouseUp", spot);
    await sleep(250);
  }
  const opened = await win.evaluate(() => window.__opened);
  check("clicks open the chats that need you, one at a time, oldest first", opened.join() === [A, B, A].join(), opened);

  // A Percy shown by another workspace's copy hands a click over like this: a second start with the chat's id.
  const exe = await app.evaluate(() => process.execPath);
  spawnSync(exe, [root, `--open-chat=${B}`], { env: launchEnv(), windowsHide: true, timeout: 30_000 });
  check("a click handed over by another workspace opens the chat here", !!(await until(async () => (await win.evaluate(() => window.__opened)).length === 4 && (await win.evaluate(() => window.__opened)).at(-1) === B)), await win.evaluate(() => window.__opened));

  // Picked up, and down again. The real mouse is elsewhere with no button held, which can end the
  // pretend drag at once: so every pose is written down as it comes.
  const noted = () =>
    petPage(app).evaluate(() => {
      window.__poses = [document.body.dataset.pose];
      window.__watch ??= new MutationObserver(() => window.__poses.push(document.body.dataset.pose));
      window.__watch.observe(document.body, { attributes: true, attributeFilter: ["data-pose"] });
    });
  const poses = () => petPage(app).evaluate(() => [...new Set(window.__poses)]);
  await noted();
  await mouse("mouseDown", spot);
  await mouse("mouseMove", { x: spot.x + 30, y: spot.y - 20 }, { modifiers: ["leftButtonDown"] });
  check("picked up: he dangles", !!(await until(async () => (await poses()).includes("held"), 3000)), await poses());
  await mouse("mouseUp", { x: spot.x + 30, y: spot.y - 20 });
  check("let go: he lands and goes on", !!(await shows("needs-you", 12_000)));
  const p1 = await until(async () => {
    const p = await petInfo();
    return p.b.y + p.b.height === p.floor && p;
  });
  check("on the taskbar's edge again", !!p1);

  // The states, by their facts.
  const now = () => Date.now();
  const states = [
    ["error", { chats: [chat(A, "gemini", { error: { kind: "auth", at: 1 } })] }],
    ["handoff", { chats: [chat(A, "codex", { moved: { from: "claude", to: "codex", at: now() + 200 } })] }],
    ["limit", { chats: [chat(A, "claude", { limit: { until: now() + 3_600_000 } })] }],
    ["agents", { chats: [chat(A, "claude", { doing: "write" }), chat(B, "codex", { doing: "run" })] }],
    ["typing", { chats: [chat(A, "claude", { doing: "write" })] }],
    ["offline", { offline: true }],
    ["update", { update: true }],
    ["finished", { chats: [chat(A, "claude", { finishedAt: 1 })] }],
  ];
  for (const [want, f] of states) {
    if (want === "handoff") f.chats[0].moved.at = now();
    tell(f);
    check(`shows "${want}"`, !!(await shows(want, 6000)), await pose());
  }

  // Size, from Settings.
  await settings.getByRole("button", { name: "Size" }).or(settings.getByRole("combobox", { name: "Size" })).first().click();
  await settings.getByRole("option", { name: "Large" }).click();
  const big = await until(async () => {
    const p = await petInfo();
    return p.b.height > p0.b.height && p.b.y + p.b.height === p.floor && p;
  });
  check("large: about twice the size, on the edge", !!big && big.b.height - 44 > 1.6 * (p0.b.height - 44), big?.b);
  await win.evaluate(() => window.conversations.pet.set({ size: "small" }));
  await until(async () => (await petInfo()).b.height === p0.b.height);

  // Less motion: one still picture, and no flying.
  await petPage(app).emulateMedia({ reducedMotion: "reduce" });
  tell({ syncingSince: 1 });
  check("less motion: a sync is a still picture", !!(await shows("syncing", 3000)));
  const pics = [];
  for (let i = 0; i < 4; i++) {
    pics.push(await petPage(app).evaluate(() => document.getElementById("stage").toDataURL()));
    await sleep(170);
  }
  const still = await petInfo();
  check("nothing on it moves, and he stays on the edge", new Set(pics).size === 1 && still.b.y + still.b.height === still.floor);
  await petPage(app).emulateMedia({ reducedMotion: null });

  // His menu.
  tell({ chats: [chat(A, "claude", { finishedAt: 1 })] });
  await shows("finished", 8000);
  const menu = async () => {
    const p = await onHim();
    await mouse("mouseMove", p);
    await mouse("mouseDown", p, { button: "right" });
    await mouse("mouseUp", p, { button: "right" });
    await petPage(app).evaluate(() => dispatchEvent(new MouseEvent("contextmenu", { cancelable: true })));
    return until(async () => {
      for (const w of app.windows()) if (!w.isClosed() && w.url().endsWith("/pet/index.html") && (await w.locator("#menu button").count()) === 4) return w;
    }, 5000);
  };
  let m = await menu();
  check("right-click: his menu", !!m && (await m.locator("#menu button").allTextContents()).join() === "Open chat,Snooze for an hour,Hide Percy,Settings", m && (await m.locator("#menu button").allTextContents()));
  await sleep(200);
  await m.screenshot({ path: path.join(out, "percy-menu.png"), omitBackground: true });
  await petPage(app).screenshot({ path: path.join(out, "percy-finished.png"), omitBackground: true });
  await m.emulateMedia({ colorScheme: "dark" });
  await sleep(150);
  await m.screenshot({ path: path.join(out, "percy-menu-dark.png"), omitBackground: true });
  await m.emulateMedia({ colorScheme: "light" });
  await m.keyboard.press("ArrowDown");
  const focus = await m.evaluate(() => document.activeElement?.textContent);
  check("with the keyboard too", focus === "Snooze for an hour", focus);
  app.menu = m;
  await m.keyboard.press("Enter").catch(() => {});
  check("snoozed: he sleeps where he is, and Settings says until when", !!(await shows("sleep", 8000)) && !!petPage(app) && /Snoozed until \d/.test((await until(() => settings.getByText(/Snoozed until/).textContent())) ?? ""));
  await settings.screenshot({ path: path.join(out, "percy-settings-snoozed.png") });
  await settings.getByRole("button", { name: "Wake him" }).click();
  check("woken", !!(await find()));

  // Full screen and Do Not Disturb.
  windowsSays("3 0 1");
  check("full screen: hidden", !!(await until(() => !petPage(app))) && (await win.evaluate(() => window.conversations.pet.get())).hidden === "fullscreen");
  windowsSays("5 0 1");
  check("full screen over: back", !!(await find()) && !!(await shows("finished", 8000)));
  windowsSays("5 1 1");
  await sleep(500);
  tell({ chats: [chat(A, "claude", { doing: "write" })] });
  await shows("typing", 4000);
  const drawn = new Set();
  await until(async () => drawn.add(await petPage(app).evaluate(() => document.getElementById("stage").toDataURL())).size > 1, 8000);
  check("Do Not Disturb: he stays, and moves as always", drawn.size > 1 && (await win.evaluate(() => window.conversations.pet.get())).hidden === null);
  await noted();
  const held = await onHim();
  await mouse("mouseMove", held);
  await mouse("mouseDown", held);
  await mouse("mouseMove", { x: held.x + 10, y: held.y - 220 }, { modifiers: ["leftButtonDown"] });
  await until(async () => (await poses()).includes("held"), 3000);
  await mouse("mouseUp", { x: held.x + 10, y: held.y - 220 });
  check("let go high up he flutters down, then too", !!(await until(async () => (await poses()).includes("flutter"), 3000)) && !!(await shows("typing", 8000)), await poses());
  windowsSays("5 0 1");
  // Room in the taskbar, then less of it, then none.
  const screenNow = await app.evaluate(({ screen }) => ({ ...screen.getPrimaryDisplay().bounds, scale: screen.getPrimaryDisplay().scaleFactor, edge: screen.getPrimaryDisplay().workArea.height }));
  const gap = (x, w) => `${[x, screenNow.edge, w, screenNow.height - screenNow.edge].map((n) => Math.round(n * screenNow.scale)).join(",")}`;
  const middle = async () => (await petInfo().then((p) => p.b.x + p.b.width / 2));
  if (screenNow.height - screenNow.edge >= 40) {
    windowsSays(`5 0 1 ${gap(200, 600)}`);
    check("room in the taskbar: he steps into it", !!(await until(async () => { const p = await petInfo(); return p.b.y + p.b.height === screenNow.height - 3 && (await middle()) < 800; })), (await petInfo()).b);
    windowsSays(`5 0 1 ${gap(200, 300)}`);
    check("less room: he moves over", !!(await until(async () => (await middle()) < 500)), await middle());
    windowsSays("5 0 1");
    check("none: he is on its edge", !!(await until(async () => { const p = await petInfo(); return p.b.y + p.b.height === p.floor; })));
  }
  tell({ chats: [chat(A, "claude", { finishedAt: 1 })] });
  await shows("finished", 8000);
  windowsSays("5 0 2");
  await sleep(500);
  const p2 = await petInfo();
  check("Explorer started again: still there, on the edge", !!p2 && p2.b.y + p2.b.height === p2.floor);

  // One real chat, through the app's own events.
  if (!process.argv.includes("--no-chat")) {
    tell({});
    const projectId = "folder:percy-e2e";
    await win.evaluate(({ projectId, scratch }) => window.conversations.settings.get().then((s) => window.conversations.settings.set({ folders: { ...s.folders, [projectId]: scratch } })), { projectId, scratch });
    await settings.bringToFront();
    await noted();
    await win.evaluate(() => {
      window.__doing = [];
      window.conversations.on("chat-status", (s) => window.__doing.push([s.conversationId, s.doing]));
    });
    const r = await win.evaluate((projectId) => window.conversations.chat.send(null, "Use the Read tool (not a command) on the file windows-state.txt in this folder, then reply with just the word DONE.", { projectId, model: "haiku", permissionMode: "default" }), projectId);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "Settings")?.focus());
    // Should it ask first, he holds up his sign; reading that one file is allowed, anything else isn't.
    const asked = [];
    const answering = setInterval(() => void win.evaluate((id) => window.conversations.chat.pending().then((all) => all.filter((p) => p.conversationId === id).map((p) => {
      void window.conversations.chat.respond(p.requestId, p.toolName === "Read" ? "allow" : "deny");
      return `${p.toolName} ${JSON.stringify(p.input ?? "")}`;
    })), r.conversationId).then((x) => asked.push(...x)).catch(() => {}), 1500);
    const done = await shows("finished", 90_000);
    clearInterval(answering);
    if (asked.length) console.log("      it asked:", asked.join(" | ").slice(0, 400));
    // A file this small is read faster than a pose is held, so the reading is checked in the event.
    const doing = (await win.evaluate(() => window.__doing)).filter(([id]) => id === r.conversationId).map(([, d]) => d);
    check("a real chat: he works, then stands by its letter", !!done && (await poses()).includes("typing"), await poses());
    check("its status said it was reading", doing.includes("read"), [...new Set(doing)]);
    await mouse("mouseMove", await onHim());
    await sleep(500);
    check("and says no more than that", (await petPage(app).locator("#line").textContent()) === "Claude finished", await petPage(app).locator("#line").textContent());
    const p = await onHim();
    await mouse("mouseDown", p);
    await mouse("mouseUp", p);
    const last = await until(async () => (await win.evaluate(() => window.__opened)).at(-1) === r.conversationId);
    check("a click opens it, and the letter is gone", !!last && !!(await until(async () => (await pose()) !== "finished", 6000)), await pose());

    // "Looking at it" goes by the chat open in the window: New chat means no longer.
    await app.evaluate(({ ipcMain }) => {
      const was = ipcMain._invokeHandlers.get("pet:open");
      globalThis.__open = [];
      ipcMain._invokeHandlers.set("pet:open", (e, id) => (globalThis.__open.push(id), was(e, id)));
    });
    await win.keyboard.press("Control+n");
    check("New chat: the one before is no longer the one you look at", !!(await until(() => app.evaluate(() => globalThis.__open.length > 0 && globalThis.__open.at(-1) === null))), await app.evaluate(() => globalThis.__open));
  }

  // Crashes: he comes back twice, then stays away; the app never notices.
  const crash = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith("/pet/index.html"))?.webContents.forcefullyCrashRenderer());
  for (let i = 0; i < 3; i++) {
    const before = petPage(app);
    await crash();
    await until(() => petPage(app) !== before, 3000);
    if (i < 2) await sleep(500);
    if (i < 2) check(`crash ${i + 1}: he comes back`, !!(await find()) && !!(await until(async () => !!(await pose()), 8000)));
  }
  await sleep(2600);
  check("a third crash: another workspace's copy may take over", (await win.evaluate(() => window.conversations.pet.get())).hidden === null);
  tell({}, { gaveUp: true });
  await sleep(500);
  check("a third crash: he stays away, and Settings says so", !petPage(app) && (await win.evaluate(() => window.conversations.pet.get())).hidden === "crashed");
  check("the app goes on as if nothing happened", (await win.evaluate(() => window.conversations.app.info())).version.length > 0);
  await toggle.click();
  check("switched off again", !(await win.evaluate(() => window.conversations.pet.get())).settings.on);
} catch (e) {
  check(`the test ran to its end`, false, e.stack);
} finally {
  await app.close();
  check("quitting leaves no note behind", !fs.existsSync(path.join(dir, "ws-main.json")));
  fs.rmSync(dir, { recursive: true, force: true });
  if (!process.argv.includes("--no-chat")) collectE2eTranscripts(scratch);
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
