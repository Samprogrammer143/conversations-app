// The bridge for Percy's own page: his scene in, clicks out. He gets none of the app's API.
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("percy", {
  send: (m: unknown) => ipcRenderer.send("pet", m),
  on: (kind: "scene" | "menu" | "sound" | "gone", cb: (m: unknown) => void) => void ipcRenderer.on(`pet:${kind}`, (_e, m) => cb(m)),
});
