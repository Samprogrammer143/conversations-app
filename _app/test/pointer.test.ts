// The pointer stays visible while you type (main/pointer.ts). That Chromium does as it's told is
// tried in the real app: test/e2e/pointer.e2e.mjs.
import { describe, expect, it } from "vitest";
import { keepPointer } from "../src/main/pointer";

function line(value = "") {
  const set: [string, string | undefined][] = [];
  return { set, getSwitchValue: () => value, appendSwitch: (name: string, v?: string) => void set.push([name, v]) };
}

describe("the pointer while you type", () => {
  it("isn't hidden on Windows", () => {
    const l = line();
    keepPointer(l, "win32");
    expect(l.set).toEqual([["disable-features", "HideCursorWhileTyping"]]);
  });
  it("keeps what else was turned off, and is said once", () => {
    const l = line("OneThing,Another");
    keepPointer(l, "win32");
    expect(l.set).toEqual([["disable-features", "OneThing,Another,HideCursorWhileTyping"]]);
    const again = line("HideCursorWhileTyping");
    keepPointer(again, "win32");
    expect(again.set).toEqual([]);
  });
  it("is left to macOS on a Mac", () => {
    const l = line();
    keepPointer(l, "darwin");
    expect(l.set).toEqual([]);
  });
});
