// A hidden Windows desktop to try the app's pointer on, without touching the screen or the
// mouse (pointer.e2e.mjs). Reads commands from stdin, one a line, and answers each with a line:
//   start <command line>   key <vk> <char>   move   level main|box   stop
using System; using System.Text; using System.Threading; using System.Runtime.InteropServices;
public class HiddenDesktop {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct SI { public int cb; public string r, desk, title; public int x, y, xs, ys, xc, yc, fa, flags; public short sw, cr2; public IntPtr r2, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr p, t; public int pid, tid; }
  [DllImport("user32", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktop(string n, IntPtr d, IntPtr m, int f, uint a, IntPtr s);
  [DllImport("user32", SetLastError = true)] static extern bool SetThreadDesktop(IntPtr d);
  [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcess(string a, StringBuilder c, IntPtr x, IntPtr y, bool h, uint f, IntPtr e, string d, ref SI s, out PI p);
  delegate bool EW(IntPtr h, IntPtr l);
  [DllImport("user32")] static extern bool EnumDesktopWindows(IntPtr d, EW f, IntPtr l);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32", SetLastError = true)] static extern bool AttachThreadInput(uint a, uint b, bool f);
  [DllImport("kernel32")] static extern uint GetCurrentThreadId();
  [DllImport("user32")] static extern int ShowCursor(bool s);
  static IntPtr D; static PI pi;
  static IntPtr Find(string cls) {
    IntPtr r = IntPtr.Zero;
    for (int i = 0; i < 100 && r == IntPtr.Zero; i++) {
      EnumDesktopWindows(D, (h, l) => { uint p; GetWindowThreadProcessId(h, out p); var c = new StringBuilder(99); GetClassName(h, c, 99); if (p == pi.pid && IsWindowVisible(h) && c.ToString() == cls) r = h; return true; }, IntPtr.Zero);
      if (r == IntPtr.Zero) Thread.Sleep(100);
    }
    return r;
  }
  const string MAIN = "Chrome_WidgetWin_1", BOX = "#32770";
  // Below 0: hidden (Windows counts the calls that hide and show it).
  static string Level(IntPtr h) {
    if (h == IntPtr.Zero) return "no window";
    uint p; uint t = GetWindowThreadProcessId(h, out p), me = GetCurrentThreadId();
    if (!AttachThreadInput(me, t, true)) return "not attached " + Marshal.GetLastWin32Error();
    ShowCursor(true); int b = ShowCursor(false); AttachThreadInput(me, t, false);
    return b.ToString();
  }
  static string Do(string line) {
    var a = line.Split(' ');
    if (a[0] == "start") {
      var si = new SI(); si.cb = Marshal.SizeOf(si); si.desk = "pigeon-pointer-test";
      if (!CreateProcess(null, new StringBuilder(line.Substring(6)), IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, null, ref si, out pi)) return "failed " + Marshal.GetLastWin32Error();
      return "pid " + pi.pid;
    }
    if (a[0] == "level") { var h = Find(a[1] == "box" ? BOX : MAIN); Thread.Sleep(400); return Level(h); }
    var w = Find(MAIN);
    if (a[0] == "move") { for (int i = 0; i < 3; i++) { PostMessage(w, 0x200, IntPtr.Zero, (IntPtr)((300 << 16) | (300 + i * 9))); Thread.Sleep(100); } return "ok"; }
    if (a[0] == "key") { int vk = int.Parse(a[1]); PostMessage(w, 0x100, (IntPtr)vk, (IntPtr)1); if (a.Length > 2) PostMessage(w, 0x102, (IntPtr)int.Parse(a[2]), (IntPtr)1); Thread.Sleep(40); PostMessage(w, 0x101, (IntPtr)vk, unchecked((IntPtr)(int)0xC0000001)); Thread.Sleep(200); return "ok"; }
    return "?";
  }
  public static void Run() {
    var th = new Thread(() => {
      D = CreateDesktop("pigeon-pointer-test", IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero);
      if (D == IntPtr.Zero || !SetThreadDesktop(D)) { Console.WriteLine("no desktop"); return; }
      Console.WriteLine("ready");
      string s; while ((s = Console.ReadLine()) != null && s != "stop") Console.WriteLine(Do(s));
    });
    th.Start(); th.Join();
  }
}
