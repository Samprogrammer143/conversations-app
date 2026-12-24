// What the window asks about your servers (Figma "Your own server", V1 to V7).

import path from "node:path";
import { dialog, shell, type BrowserWindow } from "electron";
import type { ServerConnected, ServerTool } from "../../shared/types";
import { log } from "../log";
import { SERVER_TOOLS, servers, type Server } from "./index";
import { cancelSignIn, signInCode, signInOnServer } from "./signin";

const NOT_HERE = "That server isn’t in Pigeon any more.";
const isTool = (v: unknown): v is ServerTool => SERVER_TOOLS.includes(v as ServerTool);
const text = (v: unknown, max: number) => (typeof v === "string" && v.length <= max && !/[\u0000-\u001f]/.test(v) ? v : "");

export function registerServers(o: {
  handle: (channel: string, fn: (...args: any[]) => unknown) => void;
  broadcast: (event: string, payload: unknown) => void;
  window: () => BrowserWindow | null;
  /** The name is one of your PCs'. */
  isPc: (name: string) => boolean;
  addProject: (id: string, folder: string) => void;
}) {
  const { handle, broadcast } = o;
  servers.on("changed", () => broadcast("servers", servers.list()));
  servers.on("ask", (a) => broadcast("server-ask", a));
  servers.on("asked", (id: string) => broadcast("server-asked", id));

  const on = <T>(id: unknown, f: (s: Server) => Promise<T>, no: T): Promise<T> | T => {
    const s = servers.get(id);
    return s ? f(s) : no;
  };
  /** In: the programs it lacks go there now, while the window shows how far it is. */
  const prepared = (r: ServerConnected) => {
    if (r.ok) void servers.get(r.id)?.prepare().catch((e: Error) => log("servers", e.message));
    return r;
  };

  handle("server:list", () => servers.list());
  handle("server:connect", async (v: unknown) => {
    const n = (v ?? {}) as Record<string, unknown>;
    const name = text(n.name, 60);
    if (o.isPc(name.trim())) return { ok: false, err: "One of your PCs has that name. Choose another." };
    const auth = n.auth === "password" ? ("password" as const) : ("key" as const);
    const password = typeof n.password === "string" && n.password.length <= 1000 ? n.password : null;
    if (auth === "password" && !password) return { ok: false, err: "Type the password." };
    return prepared(await servers.add({ address: text(n.address, 300), name, auth, password, remember: n.remember === true, keyFile: text(n.keyFile, 1000) || null }));
  });
  handle("server:confirm", async (id: unknown) => prepared(await servers.confirm(String(id))));
  handle("server:cancel", (id: unknown) => servers.forgetUnfinished(String(id)));
  // The banner's button, and Set up in its menu: connects now, with you there to answer.
  handle("server:retry", (id: unknown) => on(id, (s) => servers.tryConnect(s), { ok: false, err: NOT_HERE } as ServerConnected));
  handle("server:password", (id: unknown, password: unknown, remember: unknown) =>
    on(
      id,
      async (s) => {
        if (typeof password !== "string" || !password || password.length > 1000) return { ok: false, err: "Type the password." } as ServerConnected;
        s.setPassword(password, remember === true);
        return servers.tryConnect(s);
      },
      { ok: false, err: NOT_HERE } as ServerConnected,
    ),
  );
  handle("server:setup", (id: unknown) =>
    on(
      id,
      async (s) => {
        const r = await servers.tryConnect(s);
        if (r.ok) await s.prepare();
        return r;
      },
      { ok: false, err: NOT_HERE } as ServerConnected,
    ),
  );
  handle("server:signIn", async (id: unknown, tool: unknown) => {
    const s = servers.get(id);
    if (!s || !isTool(tool)) return { ok: false, err: NOT_HERE };
    const r = await signInOnServer(s, tool, () => broadcast("server-signed-in", { id: s.id, tool, ok: !!s.setup.signedIn?.[tool]?.in }));
    if (r.ok && r.url) void shell.openExternal(r.url).catch(() => {});
    return r;
  });
  handle("server:signInCode", (id: unknown, tool: unknown, code: unknown) => {
    const s = servers.get(id);
    return s && isTool(tool) && typeof code === "string" ? signInCode(s, tool, code) : { ok: false, err: NOT_HERE };
  });
  handle("server:signInCancel", (id: unknown, tool: unknown) => {
    const s = servers.get(id);
    if (s && isTool(tool)) cancelSignIn(s, tool);
  });
  handle("server:folders", (id: unknown, p: unknown) => servers.folders(String(id), text(p, 4000)));
  handle("server:openFolder", async (id: unknown, p: unknown) => {
    const r = await servers.openFolder(String(id), text(p, 4000));
    if (!r.ok) return r;
    o.addProject(r.folder.projectId, r.folder.dir);
    return { ok: true, id: r.folder.projectId };
  });
  handle("server:remove", (id: unknown) => servers.remove(String(id)));
  handle("server:answer", (id: unknown, a: unknown) => servers.answer(String(id), typeof a === "string" && a.length <= 1000 ? a : null));
  handle("server:asked", () => servers.asked());
  handle("server:pickKey", async () => {
    const win = o.window();
    const opts: Electron.OpenDialogOptions = { title: "Which SSH key?", buttonLabel: "Use this key", defaultPath: path.join(process.env.USERPROFILE ?? process.env.HOME ?? "", ".ssh"), properties: ["openFile", "showHiddenFiles"] };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    // (The public half says nothing about you: ssh needs the other one beside it.)
    return r.filePaths[0]?.replace(/\.pub$/i, "") ?? null;
  });
}
