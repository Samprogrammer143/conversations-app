// The mouse pointer stays visible while you type. Chromium hides it at a key press where Windows'
// "hide pointer while typing" is on (the default), and shows it again only when the mouse next moves
// over that same window. One of Windows' own boxes (a question, a folder or file picker) that opens
// straight after typing blocks that window but shares its pointer: it stayed hidden over the box,
// however much the mouse moved, until the box closed. So Chromium is told not to hide it at all.
// (Before 0.6.0 beta 7 a helper program moved the mouse a pixel just before some of the boxes, which
// did nothing when it wasn't done in 0.8 s, and most of the boxes went without.)

const FEATURE = "HideCursorWhileTyping";

/** Before the app is ready: Chromium reads its switches then. */
export function keepPointer(line: Pick<Electron.CommandLine, "getSwitchValue" | "appendSwitch">, platform: NodeJS.Platform = process.platform): void {
  if (platform !== "win32") return;
  const off = line.getSwitchValue("disable-features").split(",").filter(Boolean);
  if (!off.includes(FEATURE)) line.appendSwitch("disable-features", [...off, FEATURE].join(","));
}
