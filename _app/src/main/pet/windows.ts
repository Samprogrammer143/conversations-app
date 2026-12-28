// What only Windows knows, for Percy: a full-screen app or a presentation, Do Not Disturb, where
// the taskbar has room, and Explorer starting again (its taskbar is a new window then). One hidden PowerShell reads them
// every second and a half, says so only when something changed, and ends with the app.

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import type { Rect } from "../../pet/walk.ts";

export interface WindowsState {
  fullscreen: boolean;
  dnd: boolean;
  /** The taskbar's window: another one after Explorer has started again. */
  taskbar: string;
  /** The longest empty stretch of each taskbar, in screen pixels. */
  gaps?: Rect[];
}

const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Percy {
  [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int s);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string c, string t);
  [DllImport("ntdll.dll")] static extern int NtQueryWnfStateData(ref ulong n, IntPtr t, IntPtr s, out uint stamp, byte[] b, ref uint size);
  public static string Read() {
    int state; if (SHQueryUserNotificationState(out state) != 0) state = 0;
    ulong name = 0xD83063EA3BF1C75; uint stamp; uint size = 8; byte[] data = new byte[8];
    int quiet = -1;
    try { if (NtQueryWnfStateData(ref name, IntPtr.Zero, IntPtr.Zero, out stamp, data, ref size) == 0 && size >= 4) quiet = BitConverter.ToInt32(data, 0); } catch { }
    return state + " " + quiet + " " + FindWindow("Shell_TrayWnd", null).ToInt64();
  }
}
'@
$bars = $false
try {
Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Automation;
public static class PercyBar {
  static Condition Of(AutomationProperty p, params object[] all) {
    var list = new List<Condition>(); foreach (var v in all) list.Add(new PropertyCondition(p, v)); return new OrCondition(list.ToArray());
  }
  static readonly Condition Bars = Of(AutomationElement.ClassNameProperty, "Shell_TrayWnd", "Shell_SecondaryTrayWnd");
  static readonly Condition Things = new OrCondition(
    Of(AutomationElement.ControlTypeProperty, ControlType.Button, ControlType.SplitButton, ControlType.Edit, ControlType.ComboBox, ControlType.MenuItem, ControlType.ListItem, ControlType.CheckBox),
    new PropertyCondition(AutomationElement.ClassNameProperty, "TrayNotifyWnd"));
  public static string Read() {
    var said = new List<string>();
    var ask = new CacheRequest(); ask.Add(AutomationElement.BoundingRectangleProperty); ask.AutomationElementMode = AutomationElementMode.Full;
    using (ask.Activate())
      foreach (AutomationElement bar in AutomationElement.RootElement.FindAll(TreeScope.Children, Bars)) {
        Rect b = bar.Cached.BoundingRectangle; if (b.IsEmpty || b.Width < b.Height) continue;
        var taken = new List<Rect>();
        foreach (AutomationElement e in bar.FindAll(TreeScope.Descendants, Things)) { Rect r = e.Cached.BoundingRectangle; if (!r.IsEmpty && r.Width > 0) taken.Add(r); }
        if (taken.Count == 0) continue;
        taken.Sort((x, y) => x.Left.CompareTo(y.Left));
        double at = b.Left, from = b.Left, to = b.Left;
        foreach (Rect r in taken) { if (r.Left - at > to - from) { from = at; to = r.Left; } at = Math.Max(at, r.Right); }
        if (b.Right - at > to - from) { from = at; to = b.Right; }
        said.Add((int)from + "," + (int)b.Top + "," + (int)(to - from) + "," + (int)b.Height);
      }
    return said.Count == 0 ? "" : " " + string.Join(";", said.ToArray());
  }
}
'@
$bars = $true
} catch { }
# He stands in the taskbar, which comes to the front of everything when it is used. Windows says so
# as it happens, and he is put back in front at once: a timer alone would let him blink.
try {
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;
public static class PercyFront {
  delegate void Hook(IntPtr k, uint e, IntPtr h, int o, int c, uint t, uint ms);
  delegate bool Each(IntPtr h, IntPtr p);
  struct Box { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct Msg { public IntPtr h; public uint m; public IntPtr w, l; public uint t; public int x, y; }
  [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint a, uint b, IntPtr m, Hook f, uint pid, uint tid, uint flags);
  [DllImport("user32.dll")] static extern int GetMessage(out Msg m, IntPtr h, uint a, uint b);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Box b);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int c, uint flags);
  static uint app; static IntPtr him; static Hook kept;
  static string Text(IntPtr h, bool name) { var s = new StringBuilder(64); if (name) GetWindowText(h, s, 64); else GetClassName(h, s, 64); return s.ToString(); }
  static void Look() {
    if (him == IntPtr.Zero || !IsWindow(him)) {
      him = IntPtr.Zero;
      EnumWindows((h, p) => { uint pid; GetWindowThreadProcessId(h, out pid); if (pid != app || !IsWindowVisible(h) || !Text(h, true).StartsWith("Percy")) return true; him = h; return false; }, IntPtr.Zero);
      if (him == IntPtr.Zero) return;
    }
    Box me; if (!IsWindowVisible(him) || !GetWindowRect(him, out me)) return;
    int n = 0;
    for (IntPtr h = GetWindow(him, 3); h != IntPtr.Zero && n < 500; h = GetWindow(h, 3), n++) {
      if (!Text(h, false).EndsWith("TrayWnd")) continue;
      Box bar; GetWindowRect(h, out bar);
      // In it, not on top of it or beside it.
      if (me.B > bar.T + 2 && me.B <= bar.B && me.L < bar.R && me.R > bar.L) { SetWindowPos(him, (IntPtr)(-1), 0, 0, 0, 0, 0x4013); return; }
    }
  }
  public static void Start(int pid) {
    app = (uint)pid;
    var t = new Thread(() => {
      kept = (k, e, h, o, c, th, ms) => { try { Look(); } catch { } };
      SetWinEventHook(3, 3, IntPtr.Zero, kept, 0, 0, 0);
      SetWinEventHook(0x8004, 0x8004, IntPtr.Zero, kept, 0, 0, 0);
      Msg m; while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) { }
    });
    t.IsBackground = true; t.Start();
  }
}
'@
[PercyFront]::Start([int]$env:PERCY_APP)
} catch { }
$gaps = ''
$turn = 0
$app = [Diagnostics.Process]::GetProcessById([int]$env:PERCY_APP)
$last = ''
do {
  # (Every six seconds: asking Explorer costs more than the rest.)
  if ($bars -and $turn++ % 4 -eq 0) { try { $gaps = [PercyBar]::Read() } catch { } }
  $now = [Percy]::Read() + $gaps
  if ($now -ne $last) { $last = $now; [Console]::Out.WriteLine($now); [Console]::Out.Flush() }
} until ($app.WaitForExit(1500))
`;

/**
 * "5 0 65852": the notification state (5 is normal; 2, 3, 4 and 7 a full-screen app or a
 * presentation; 1 nobody signed in at the screen), the Do Not Disturb profile (0 off; -1 it
 * couldn't be read, an undocumented value), the taskbar's window, and where each taskbar has room.
 */
export function parseWindowsState(text: string): (WindowsState & { dndKnown: boolean }) | null {
  const m = /^(\d+) (-?\d+) (\d+)(?: ([\d,;-]+))?$/.exec(text.trim());
  if (!m) return null;
  const gaps = m[4]
    ?.split(";")
    .map((g) => g.split(",").map(Number))
    .filter((g) => g.length === 4 && g.every(Number.isFinite))
    .map(([x, y, width, height]) => ({ x, y, width, height }));
  return { fullscreen: ["1", "2", "3", "4", "7"].includes(m[1]), dnd: Number(m[2]) > 0, dndKnown: Number(m[2]) >= 0, taskbar: m[3], ...(gaps?.length ? { gaps } : {}) };
}

export class WindowsWatcher {
  private child: ChildProcess | null = null;
  private again: NodeJS.Timeout | null = null;
  private tries = 0;
  /** It can't run here (PowerShell blocked, say): not tried again until he is switched on anew. */
  private gaveUp = false;
  private saidUnknown = false;

  constructor(
    private changed: (s: WindowsState) => void,
    private log: (text: string) => void,
    /** Tests: a file with what Windows would say ("5 0 1"), instead of asking it. */
    private standIn: string | null = null,
    private run = () =>
      spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(SCRIPT, "utf16le").toString("base64")], {
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
        env: { ...process.env, PERCY_APP: String(process.pid) },
      }) as ChildProcess,
    private wait = 30_000,
  ) {}

  start() {
    if (this.child || this.again || this.gaveUp) return;
    if (this.standIn) return this.follow(this.standIn);
    const failed = (why: string) => {
      this.child = null;
      this.log(`the Windows helper stopped (${why})`);
      // Without it he works on, but doesn't know about full screen: tried again, a few times.
      if (this.tries++ < 3) this.again = setTimeout(() => ((this.again = null), this.start()), this.wait * this.tries);
      else {
        this.gaveUp = true;
        this.log("the Windows helper can't run here: he stays while an app fills the screen");
        this.changed({ fullscreen: false, dnd: false, taskbar: "" });
      }
    };
    let child: ChildProcess;
    try {
      child = this.run();
    } catch (e) {
      return failed((e as Error).message);
    }
    this.child = child;
    let rest = "";
    child.stdout!.setEncoding("utf8").on("data", (d: string) => {
      const lines = (rest + d).split("\n");
      rest = lines.pop() ?? "";
      for (const l of lines) {
        const s = parseWindowsState(l);
        if (!s || this.child !== child) continue;
        this.tries = 0;
        if (!s.dndKnown && !this.saidUnknown) this.log("Do Not Disturb can't be read on this Windows: Percy stays while it is on");
        this.saidUnknown ||= !s.dndKnown;
        this.changed(s);
      }
    });
    const ended = (why: string) => {
      if (this.child === child) failed(why);
    };
    child.on("error", (e) => ended(e.message));
    child.on("exit", (code) => ended(`code ${code}`));
  }

  private follow(file: string) {
    let last = "";
    const read = () => {
      const text = fs.readFileSync(file, "utf8");
      const s = parseWindowsState(text);
      if (s && text !== last) this.changed(s);
      last = text;
      this.again = setTimeout(read, 150);
    };
    this.again = setTimeout(read, 0);
  }

  stop() {
    if (this.again) clearTimeout(this.again);
    this.again = null;
    this.tries = 0;
    this.gaveUp = false;
    const c = this.child;
    this.child = null;
    c?.kill();
  }
}

/** One helper for the whole app, whoever follows it: the pigeon on the taskbar, the assistant, or both. */
const followers = new Set<(s: WindowsState) => void>();
let helper: WindowsWatcher | null = null;
let latest: WindowsState | null = null;
export class WindowsFeed {
  private on = false;
  private hear = (s: WindowsState) => {
    if (this.on) this.changed(s);
  };
  constructor(
    private changed: (s: WindowsState) => void,
    private log: (text: string) => void,
    private standIn: string | null = null,
  ) {}
  start() {
    if (this.on || process.platform !== "win32") return;
    this.on = true;
    followers.add(this.hear);
    if (!helper) {
      helper = new WindowsWatcher((s) => {
        latest = s;
        for (const f of [...followers]) f(s);
      }, this.log, this.standIn);
      helper.start();
    } else if (latest) setImmediate(() => latest && this.hear(latest));
  }
  stop() {
    if (!this.on) return;
    this.on = false;
    followers.delete(this.hear);
    if (followers.size) return;
    helper?.stop();
    helper = latest = null;
  }
}
