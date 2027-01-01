// The chats as Percy sees them: one whose program died is still there, with its error.
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { Chats, ownFiles, type ChatDeps } from "../src/main/percy/chats.ts";

it("a follow-up after the program closed keeps the actual starting mode, until a new choice", async () => {
  const modes: string[] = [];
  const saved = new Map<string, string>();
  let picked: string | undefined;
  let live: string | undefined;
  const deps = {
    db: () => null, ctx: () => ({}), folderFor: () => process.cwd(), folders: () => ({ p: process.cwd() }),
    usual: () => ({ model: "codex", mode: "default" }), picked: () => ({ mode: picked }),
    chat: { status: () => live ? { permissionMode: live } : null, isRunning: () => false },
    refs: () => undefined, moved: () => {},
    deliver: async (a: { permissionMode: string }) => (modes.push(a.permissionMode), { ok: true, chat: "a" }),
    lastMode: (id: string) => saved.get(id), rememberMode: (id: string, mode: string) => saved.set(id, mode),
  } as unknown as ChatDeps;
  const start = new Chats(deps);
  await start.start({ project: "p", model: "codex", text: "Clay", mode: "auto", context: "", ownCopy: false });
  const chats = new Chats(deps);
  const row = { id: "a", model: "codex" };
  Object.assign(chats, { rows: { at: Date.now(), list: [row], by: new Map([["a", row]]) } });
  const a = { id: "a", text: "Next", context: "" };
  await chats.send(a);
  live = "plan";
  await chats.send({ ...a, fallbackMode: "auto" });
  picked = "default";
  await chats.send({ ...a, fallbackMode: "auto" });
  expect(modes).toEqual(["auto", "auto", "plan", "default"]);
});


it("a chat whose program died is still seen, until it goes on or is put away", () => {
  const open = new Set(["a", "b"]);
  const status: Record<string, object> = { a: { state: "thinking", error: null }, b: { state: "idle", error: null } };
  const chat = { openIds: () => new Set(open), status: (id: string) => status[id] ?? null, pendingPermissions: () => [], folderOf: () => "C:/x", isRunning: () => false };
  const c = new Chats({ chat, db: () => null, ctx: () => ({}), looking: () => false } as unknown as ChatDeps);
  const list = ["a", "b"].map((id) => ({ id, title: id, model: "opus", cwd: "C:/x" }));
  const see = () => {
    (c as unknown as { rows: unknown }).rows = { at: Date.now(), list, by: new Map(list.map((r) => [r.id, r])) };
    return c.live().map((x) => [x.id, x.state, x.error?.title]);
  };
  c.note({ conversationId: "a", state: "thinking" });
  c.note({ conversationId: "b", state: "idle" });
  expect(see().length).toBe(2);
  open.clear();
  status.a = { state: "error", error: { title: "Claude Code stopped", body: "exit 1" } };
  c.note({ conversationId: "a", state: "error" });
  // (The other was only closed, as after a while with nothing to do.)
  expect(see()).toEqual([["a", "error", "Claude Code stopped"]]);
  delete status.a;
  expect(see()).toEqual([]);
});

it("what a chat asks permission for: the oldest first, with its whole input, and never a question's", () => {
  const ask = (requestId: string, createdAt: string, more: object = {}) => ({ requestId, conversationId: "a", createdAt, toolName: "Bash", destructive: false, ...more });
  const pending = [ask("2", "2026-12-25T10:01:00Z"), ask("1", "2026-12-25T10:00:00Z"), ask("3", "2026-12-25T09:00:00Z", { conversationId: "b", questions: [{}] })];
  const chat = { pendingPermissions: () => pending, pendingInput: (id: string) => ({ command: `echo ${id}` }) };
  const answered: [string, boolean][] = [];
  const c = new Chats({ chat, respond: (r: string, allow: boolean) => (answered.push([r, allow]), true) } as unknown as ChatDeps);
  expect(c.asking("a")).toEqual({ id: "1", tool: "Bash", input: { command: "echo 1" }, destructive: false, question: false, inside: false });
  expect(c.asking("b")).toMatchObject({ id: "3", input: null, question: true });
  expect(c.asking("c")).toBeNull();
  c.reply("1", false);
  expect(answered).toEqual([["1", false]]);
});

it("its own files: in its folder, none that starts with a dot, and never a whole home folder", () => {
  const cwd = path.join(os.homedir(), "studio", "site");
  const at = (...p: string[]) => path.join(cwd, ...p);
  for (const input of [{ file_path: at("src", "glaze.ts") }, { notebook_path: at("a.ipynb") }, { changes: [{ path: at("a.ts") }, { path: at("b.ts"), to: at("c.ts") }] }, { file_path: "src/glaze.ts" }]) expect(ownFiles(input, cwd), JSON.stringify(input)).toBe(true);
  for (const input of [{}, { file_path: 3 }, { changes: [] }, { file_path: at("..", "other", "a.ts") }, { file_path: at(".env") }, { file_path: at(".claude", "settings.json") }, { file_path: at(".git", "hooks", "x") }, { changes: [{ path: at("a.ts") }, { path: at("..", "b.ts") }] }, { changes: [{ path: at("a.ts"), to: at("..", "b.ts") }] }]) expect(ownFiles(input, cwd), JSON.stringify(input)).toBe(false);
  for (const root of [os.homedir(), path.dirname(os.homedir()), path.parse(cwd).root]) expect(ownFiles({ file_path: at("a.ts") }, root), root).toBe(false);
});

it("a chat he starts by himself asks before it does things, whatever yours usually do", async () => {
  const modes: string[] = [];
  const start = (mode: string, asks: boolean) =>
    new Chats({ db: () => null, folders: () => ({ p: process.cwd() }), usual: () => ({ model: "opus", mode }), refs: () => undefined, deliver: async (a: { permissionMode: string }) => (modes.push(a.permissionMode), { ok: true }) } as unknown as ChatDeps).start({ text: "Glaze", project: "p", model: "opus", context: "", ownCopy: false, asks });
  for (const [mode, asks] of [["bypassPermissions", true], ["auto", true], ["plan", true], ["bypassPermissions", false]] as const) await start(mode, asks);
  expect(modes).toEqual(["default", "default", "plan", "bypassPermissions"]);
});

it("a private chat isn't there for him: what he writes down goes to GitHub, and it doesn't", () => {
  const chat = { openIds: () => new Set(["a", "secret"]), status: (id: string) => ({ state: id === "a" ? "idle" : "error", error: null }), pendingPermissions: () => [], folderOf: () => "C:/x", isRunning: () => false };
  let read = 0;
  const c = new Chats({ chat, db: () => (read++, null), ctx: () => ({}), looking: () => false, hidden: (id: string) => id === "secret" } as unknown as ChatDeps);
  (c as unknown as { rows: unknown }).rows = { at: Date.now(), list: [], by: new Map() };
  expect(c.live().map((x) => x.id)).toEqual(["a"]);
  read = 0;
  expect(c.text("secret", 1000)).toEqual({ all: "", yours: "" });
  expect(read).toBe(0);
});
