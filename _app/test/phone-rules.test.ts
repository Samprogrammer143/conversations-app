// What a phone may ask its PC for, and hear back (phase 7: models, usage, /mcp, its own copy).
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

process.env.CONVERSATIONS_DATA_DIR = path.join(os.tmpdir(), `conversations-test-phone-${process.pid}`);
const { REMOTE_CHANNELS, REMOTE_EVENTS, phoneVersion, remoteRefusal } = await import("../src/main/remote/phone-link");

describe("a phone's calls", () => {
  it("can reach the models, both plans' usage, /mcp and its own copy", () => {
    for (const ch of ["chat:models", "chat:setModel", "chat:usage", "codex:usage", "codex:account", "chat:mcp", "chat:mcpAction", "copy:get", "copy:diff", "copy:merge", "copy:discard"]) expect(REMOTE_CHANNELS.has(ch), ch).toBe(true);
  });
  it("and Percy, the automations you have, a chat's project, and a PC that wants to join", () => {
    for (const ch of ["percy:state", "percy:write", "percy:react", "percy:decide", "percy:call", "percy:callEnd", "percy:callWords", "auto:list", "auto:run", "auto:update", "project:sortApply", "follow:view", "follow:add", "guide:approve", "guide:decline", "server:list", "phone:news"]) expect(REMOTE_CHANNELS.has(ch), ch).toBe(true);
  });
  it("when an automation runs, its model and how freely can be set from a phone; what it does only on the PC", () => {
    for (const p of [{ paused: true }, { model: "claude-opus-5-6" }, { permissionMode: "auto" }, { schedule: { kind: "daily", time: "08:00" } }]) expect(remoteRefusal("auto:update", ["id", p])).toBeNull();
    for (const p of [{ folder: "C:\\x" }, { projectId: "p" }, { ownCopy: false }]) expect(remoteRefusal("auto:update", ["id", p])).toMatch(/on the PC/);
    expect(remoteRefusal("auto:update", ["id", { paused: true, prompt: "x" }])).toMatch(/on the PC/);
    expect(remoteRefusal("auto:update", ["id"])).toMatch(/on the PC/);
  });
  it("not Codex's install or sign-in, new automations, or the PC's pickers and sign-ins", () => {
    for (const ch of ["settings:set", "settings:confirmBypass", "codex:install", "codex:signIn", "codex:signOut", "auto:create", "auto:remove", "app:pickFolder", "workspace:switch", "workspace:setTeam", "follow:bringPick", "follow:open", "percy:signInApp", "percy:phoneStart", "percy:callKey", "percy:open", "guide:recovery", "guide:ask", "server:password", "server:connect", "project:open"]) expect(REMOTE_CHANNELS.has(ch), ch).toBe(false);
  });
  it("your connections, but not a command to run, nor signing in to a model", () => {
    for (const ch of ["connections:list", "connections:connect", "connections:signIn", "connections:remove", "connections:setModel", "connections:asks", "guide:accounts"]) expect(REMOTE_CHANNELS.has(ch), ch).toBe(true);
    for (const ch of ["connections:other", "connections:tryIt", "guide:signIn", "guide:install", "guide:openPage", "guide:copyPage"]) expect(REMOTE_CHANNELS.has(ch), ch).toBe(false);
    expect(REMOTE_EVENTS.has("connections")).toBe(true);
    // (Its sign-in page would be in it.)
    expect(REMOTE_EVENTS.has("guide-accounts")).toBe(false);
  });
  it("nothing for another folder of the PC", () => {
    expect(remoteRefusal("chat:mcp", ["id", null, "C:\\Windows"])).toMatch(/listed on the PC/);
    expect(remoteRefusal("chat:mcp", ["id", "proj", null])).toBeNull();
    expect(remoteRefusal("copy:can", ["proj", "C:\\x"])).toMatch(/starts on the PC/);
    expect(remoteRefusal("copy:can", ["proj", null])).toBeNull();
    expect(remoteRefusal("chat:send", [null, "hi", { asBranch: true }])).toBeNull();
  });
  it("has phone versions where something would open on the PC, or be too big for the relay", () => {
    expect(phoneVersion("chat:mcpAction")).toBe("chat:mcpAction#phone");
    expect(phoneVersion("copy:diff")).toBe("copy:diff#phone");
  });
});

describe("what a phone hears", () => {
  it("ChatGPT's usage and sign-in, a model switch, and its own copy changing", () => {
    for (const ev of ["usage", "codex-usage", "codex-account", "model-switched", "copy-changed"]) expect(REMOTE_EVENTS.has(ev), ev).toBe(true);
    for (const ev of ["percy", "automations-changed", "pairing", "phone-news", "follow", "servers"]) expect(REMOTE_EVENTS.has(ev), ev).toBe(true);
    for (const ev of ["toast", "server-ask", "browser-state", "guide"]) expect(REMOTE_EVENTS.has(ev), ev).toBe(false);
  });
});
