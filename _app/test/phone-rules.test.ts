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
  it("not Codex's install or sign-in, automations, or the PC's pickers", () => {
    for (const ch of ["codex:install", "codex:signIn", "codex:signOut", "auto:create", "auto:run", "app:pickFolder", "workspace:switch"]) expect(REMOTE_CHANNELS.has(ch), ch).toBe(false);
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
    expect(REMOTE_EVENTS.has("automations-changed")).toBe(false);
  });
});
