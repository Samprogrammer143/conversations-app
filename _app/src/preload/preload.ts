// The only bridge between the window (sandboxed, no Node) and the app.
import { contextBridge, ipcRenderer } from "electron";
import { makeApi } from "../shared/make-api";

const kindArg = process.argv.find((a) => a.startsWith("--window-kind="));

// A call to the bridge, even from Settings, is not a tick. Observe both
// actions in the isolated preload world and consume the click only once.
let tick: HTMLInputElement | null = null;
let confirming = false;
if (kindArg === "--window-kind=settings") {
  window.addEventListener("click", (e) => {
    const target = e.target;
    if (!e.isTrusted || !(target instanceof Element)) return;
    if (target instanceof HTMLInputElement && target.hasAttribute("data-bypass-tick")) tick = target.checked ? target : null;
    if (target.closest("[data-bypass-confirm]") && tick?.isConnected && tick.checked) {
      tick = null;
      confirming = true;
      setTimeout(() => (confirming = false), 0);
    }
  }, true);
}

const api = makeApi({
  invoke: (channel, ...args) => {
    if (channel === "settings:confirmBypass") {
      if (!confirming) return Promise.reject(new Error("Confirm in Settings."));
      confirming = false;
    }
    return ipcRenderer.invoke(channel, ...args);
  },
  send: (channel, ...args) => ipcRenderer.send(channel, ...args),
  on: (event, cb) => {
    const listener = (_e: unknown, payload: unknown) => cb(payload);
    ipcRenderer.on(`event:${event}`, listener);
    return () => ipcRenderer.removeListener(`event:${event}`, listener);
  },
  windowKind: kindArg ? kindArg.slice("--window-kind=".length) : "main",
  platform: process.platform,
});

contextBridge.exposeInMainWorld("conversations", api);
