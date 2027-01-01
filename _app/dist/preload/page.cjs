"use strict";

// src/preload/page.ts
var import_electron = require("electron");
var edited = false;
for (const event of ["beforeinput", "input", "change", "compositionstart", "drop"]) {
  window.addEventListener(event, () => {
    if (!edited) import_electron.ipcRenderer.send("page:edited");
    edited = true;
  }, true);
}
import_electron.contextBridge.executeInMainWorld({
  func: (ask, tell) => {
    const own = { confirm: window.confirm.bind(window), alert: window.alert.bind(window) };
    const words = (v) => v === void 0 ? "" : String(v);
    window.prompt = function prompt(message, preset) {
      return ask(words(message), words(preset));
    };
    window.confirm = function confirm(message) {
      tell(true, words(message));
      try {
        return own.confirm(words(message));
      } finally {
        tell(false, "");
      }
    };
    window.alert = function alert(message) {
      tell(true, words(message));
      try {
        own.alert(words(message));
      } finally {
        tell(false, "");
      }
    };
  },
  args: [
    (message, preset) => {
      const answer = import_electron.ipcRenderer.sendSync("page:prompt", String(message).slice(0, 4e3), String(preset).slice(0, 4e3));
      return typeof answer === "string" ? answer : null;
    },
    (open, message) => import_electron.ipcRenderer.send("page:box", open === true, String(message).slice(0, 4e3))
  ]
});
