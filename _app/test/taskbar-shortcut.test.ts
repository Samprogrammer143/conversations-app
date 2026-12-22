import path from "node:path";
import { describe, expect, it } from "vitest";
import { keepTaskbarShortcut } from "../src/main/taskbar-shortcut";

const dir = path.resolve("/menu");
const exe = path.resolve("/apps/conversations/Conversations.exe");
const pigeon = path.join(dir, "Pigeon.lnk");
const old = path.join(dir, "Conversations.lnk");

function run(links: Record<string, string>, program = exe, programs = [exe]) {
  const hidden: string[] = [];
  const made: { file: string; target: string; appUserModelId: string }[] = [];
  const result = keepTaskbarShortcut({
    dir,
    exe: program,
    appId: "com.samcan.conversations",
    exists: (f) => f in links || programs.includes(f),
    target: (f) => {
      if (links[f] === "damaged") throw new Error("not a shortcut");
      return links[f];
    },
    create: (file, l) => (made.push({ file, target: l.target, appUserModelId: l.appUserModelId }), true),
    hide: (f) => hidden.push(f),
  });
  return { result, hidden, made };
}

describe("The shortcut the taskbar takes Pigeon's icon from", () => {
  it("is kept and hidden, never deleted", () => {
    expect(run({ [pigeon]: exe, [old]: exe.toUpperCase() })).toEqual({ result: "hidden", hidden: [old], made: [] });
  });
  it("is put back, hidden, where an earlier version deleted it", () => {
    expect(run({ [pigeon]: exe })).toEqual({ result: "added", hidden: [old], made: [{ file: old, target: exe, appUserModelId: "com.samcan.conversations" }] });
  });
  it("is made again when it is damaged or leads nowhere", () => {
    expect(run({ [pigeon]: exe, [old]: "damaged" }).result).toBe("added");
    expect(run({ [pigeon]: exe, [old]: path.resolve("/gone/Conversations.exe") }).result).toBe("added");
  });
  it("is never touched by another copy of the program (Pigeon's own shortcut opens the installed one)", () => {
    const copy = path.resolve("/release/win-unpacked/Conversations.exe");
    expect(run({ [pigeon]: exe }, copy)).toEqual({ result: null, hidden: [], made: [] });
    expect(run({ [pigeon]: "damaged" })).toEqual({ result: null, hidden: [], made: [] });
  });
  it("is left alone when it opens another program, before Pigeon has a shortcut, or when the program is named Pigeon", () => {
    const other = path.resolve("/other/Conversations.exe");
    expect(run({ [pigeon]: exe, [old]: other }, exe, [exe, other]).result).toBeNull();
    expect(run({ [old]: exe })).toEqual({ result: null, hidden: [], made: [] });
    expect(run({ [pigeon]: path.resolve("/apps/Pigeon.exe") }, path.resolve("/apps/Pigeon.exe"))).toEqual({ result: null, hidden: [], made: [] });
  });
});
