// How Claude Code is started in a window of its own. Nothing goes through a shell
// command line: the folder and arguments are passed as arguments, so a folder
// named "a&b", "50%" or "it's" stays a folder name and never becomes a command.

// PowerShell ends a single-quoted string at any of these, not only at ': the
// typographic quotes ‘ ’ ‚ ‛ count too. Inside the string, each is written twice.
const PS_SINGLE_QUOTES = /['‘’‚‛]/g;

/** PowerShell single-quoted string: nothing inside is expanded, and no quote ends it early. */
export const psQuote = (s: string) => `'${s.replace(PS_SINGLE_QUOTES, (q) => q + q)}'`;

/** A PowerShell script as -EncodedCommand takes it (UTF-16LE, base64). */
export const encodePowerShell = (script: string) => Buffer.from(script, "utf16le").toString("base64");

/** POSIX shell single-quoted string: nothing inside is expanded, and a ' is closed, escaped and reopened. */
export const shQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * A Mac: a new window of the Terminal app, running Claude Code in the folder. The command
 * line goes to AppleScript as an argument (argv), never inside the script's own text.
 */
export function macTerminalCommand(folder: string, exe: string, args: string[]): { file: string; args: string[] } {
  return macTerminalLine(`cd ${shQuote(folder)} && exec ${[exe, ...args].map(shQuote).join(" ")}`);
}

/** A Mac: a new Terminal window running this shell line (already quoted by the caller). */
export function macTerminalLine(line: string): { file: string; args: string[] } {
  const script = ["on run argv", 'tell application "Terminal"', "activate", "do script (item 1 of argv)", "end tell", "end run"];
  return { file: "/usr/bin/osascript", args: [...script.flatMap((l) => ["-e", l]), line] };
}

/** Windows Terminal when it is there; otherwise a plain console window through Start-Process. */
export function terminalCommand(folder: string, exe: string, args: string[], useWt: boolean): { file: string; args: string[] } {
  // wt reads ";" as "new tab": use it only when nothing passed to it has one.
  if (useWt && ![folder, exe, ...args].some((a) => a.includes(";"))) return { file: "wt.exe", args: ["-d", folder, exe, ...args] };
  const script = `Start-Process -FilePath ${psQuote(exe)} -WorkingDirectory ${psQuote(folder)}${args.length ? ` -ArgumentList ${args.map(psQuote).join(",")}` : ""}`;
  return { file: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePowerShell(script)] };
}
