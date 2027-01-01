// The one thing a web page in the built-in browser gets from the app: its pop-up boxes. Electron has no
// prompt() (it throws, and the page's own code stops there), and a page showing a confirm() or an alert()
// answers nothing until you do. So prompt() asks the app (which answers it, or cancels it as Cancel does),
// and the app is told while one of the others is open. The page gets no channel and nothing else.

import { contextBridge, ipcRenderer } from "electron";

// Just the fact that something changed, never field values. Capture in the
// isolated world, including pasted text, editable elements and file pickers.
let edited = false;
for (const event of ["beforeinput", "input", "change", "compositionstart", "drop"]) {
  window.addEventListener(event, () => {
    if (!edited) ipcRenderer.send("page:edited");
    edited = true;
  }, true);
}

contextBridge.executeInMainWorld({
  func: (ask: (message: string, preset: string) => string | null, tell: (open: boolean, message: string) => void) => {
    const own = { confirm: window.confirm.bind(window), alert: window.alert.bind(window) };
    const words = (v: unknown) => (v === undefined ? "" : String(v));
    window.prompt = function prompt(message?: string, preset?: string) {
      return ask(words(message), words(preset));
    };
    window.confirm = function confirm(message?: string) {
      tell(true, words(message));
      try {
        return own.confirm(words(message));
      } finally {
        tell(false, "");
      }
    };
    window.alert = function alert(message?: unknown) {
      tell(true, words(message));
      try {
        own.alert(words(message));
      } finally {
        tell(false, "");
      }
    };
  },
  args: [
    (message: string, preset: string) => {
      const answer: unknown = ipcRenderer.sendSync("page:prompt", String(message).slice(0, 4000), String(preset).slice(0, 4000));
      return typeof answer === "string" ? answer : null;
    },
    (open: boolean, message: string) => ipcRenderer.send("page:box", open === true, String(message).slice(0, 4000)),
  ],
});
