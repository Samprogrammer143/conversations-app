"use strict";

// src/preload/pet.ts
var import_electron = require("electron");
import_electron.contextBridge.exposeInMainWorld("percy", {
  send: (m) => import_electron.ipcRenderer.send("pet", m),
  on: (kind, cb) => void import_electron.ipcRenderer.on(`pet:${kind}`, (_e, m) => cb(m))
});
