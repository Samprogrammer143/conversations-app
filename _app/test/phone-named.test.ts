// The phone follows the PC's word on whether a call is still on, in whichever order that comes.
import { describe, expect, it } from "vitest";
import { Named } from "../src/phone/named.ts";

describe("a call that ends at the PC", () => {
  it("the id first, then its name, then none", () => {
    const n = new Named();
    expect(n.got(null)).toBe(false);
    expect(n.is("a")).toBe(false);
    expect(n.missing).toBe(false);
    expect(n.got("a")).toBe(false);
    expect(n.missing).toBe(false);
    expect(n.got(null)).toBe(true);
  });
  it("named before the phone has the id", () => {
    const n = new Named();
    n.got("a");
    expect(n.is("a")).toBe(false);
    expect(n.got("a")).toBe(false);
    expect(n.got(null)).toBe(true);
  });
  it("named and over before the phone has the id", () => {
    const n = new Named();
    n.got("a");
    n.got(null);
    expect(n.is("a")).toBe(true);
  });
  it("over before it was ever named: missing, not over at once (its name may be on its way)", () => {
    const n = new Named();
    n.is("a");
    expect(n.got(null)).toBe(false);
    expect(n.missing).toBe(true);
    expect(n.got("a")).toBe(false);
    expect(n.missing).toBe(false);
  });
  it("on so briefly that it was never named: over at once, as the PC says which one ended", () => {
    const n = new Named();
    n.is("a");
    expect(n.got(null, "before")).toBe(false);
    expect(n.got(null, "a")).toBe(true);
    const early = new Named();
    early.got(null, "a");
    expect(early.is("a")).toBe(true);
  });
  it("another call took its place", () => {
    const n = new Named();
    n.got("old");
    expect(n.is("a")).toBe(false);
    n.got("a");
    expect(n.got("b")).toBe(true);
  });
});
