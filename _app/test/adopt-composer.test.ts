// What was picked for a new chat goes with it once it has its id: the window's own store, with a stand-in for the app behind it.
import { beforeEach, describe, expect, it, vi } from "vitest";

const heard: Record<string, ((r: unknown) => void)[]> = {};
const setPermissionMode = vi.fn(async () => {});
const answers: Record<string, unknown> = {
  "composer.load": { drafts: {}, prefs: {} },
  "app.info": { claude: { found: true } },
  "list.sidebar": { projects: [] },
  "list.conversations": { rows: [], counts: { all: 1 } },
};
const LISTS = new Set(["list", "asked", "resumes", "pending"]);
const group = (g: string) =>
  new Proxy({}, { get: (_t, n: string) => (g === "chat" && n === "setPermissionMode" ? setPermissionMode : async () => answers[`${g}.${n}`] ?? (LISTS.has(n) ? [] : {})) });
const conversations = new Proxy({}, { get: (_t, g: string) => (g === "on" ? (e: string, f: (r: unknown) => void) => ((heard[e] ??= []).push(f), () => {}) : group(g)) });
Object.assign(globalThis, {
  window: Object.assign(new EventTarget(), { conversations, setTimeout, clearTimeout, setInterval, clearInterval, innerWidth: 1000, matchMedia: () => ({ matches: false, addEventListener() {} }) }),
  document: Object.assign(new EventTarget(), { body: { dataset: {} }, documentElement: { dataset: {}, style: {} }, querySelector: () => null, hasFocus: () => true }),
  localStorage: { getItem: () => null, setItem() {} },
});
const { useStore } = await import("../src/renderer/lib/store");
await useStore.getState().init().catch(() => {});

const KEY = "new:C:/p";
const ID = "11111111-2222-4333-8444-555555555555";
const st = () => useStore.getState();
const mode = (key: string) => st().composer.prefs[key]?.mode;
const hear = (m: string) => heard["mode-switched"].forEach((f) => f({ conversationId: ID, mode: m }));

describe("a new chat that got its id", () => {
  beforeEach(() => {
    setPermissionMode.mockClear();
    useStore.setState({ composer: { drafts: {}, prefs: {} } });
  });

  it("sent bypassing and switched back while it started: the chat asks, though the window heard of bypassing in between", () => {
    st().setPrefs(KEY, { mode: "bypassPermissions" });
    st().setPrefs(KEY, { mode: "default" });
    hear("bypassPermissions");
    st().adoptComposer(KEY, ID, "bypassPermissions");
    expect(setPermissionMode).toHaveBeenCalledWith(ID, "default");
    expect(mode(ID)).toBe("default");
  });

  it("nothing else picked: it stays in the mode it was sent in, and nothing more is said", () => {
    st().setPrefs(KEY, { mode: "bypassPermissions" });
    hear("bypassPermissions");
    st().adoptComposer(KEY, ID, "bypassPermissions");
    expect(setPermissionMode).not.toHaveBeenCalled();
    expect(mode(ID)).toBe("bypassPermissions");
  });

  it("a mode picked in the chat itself meanwhile stands", () => {
    st().setPrefs(KEY, { mode: "acceptEdits" });
    hear("plan");
    st().adoptComposer(KEY, ID, "bypassPermissions");
    expect(setPermissionMode).not.toHaveBeenCalled();
    expect(mode(ID)).toBe("plan");
  });

  it("bypassing picked for a new chat that was never sent isn't there for the next one", () => {
    st().setPrefs(KEY, { mode: "bypassPermissions", model: "opus" });
    st().startDraft(null, "C:/p");
    expect(mode(KEY)).toBeUndefined();
    expect(st().composer.prefs[KEY]?.model).toBe("opus");
  });
});
