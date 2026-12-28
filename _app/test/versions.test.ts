import { describe, expect, it } from "vitest";
import { compareVersions, readVersion, versionLabel, worthRestarting } from "../src/shared/versions";

const v = (version: string, beta?: number) => ({ version, ...(beta ? { beta } : {}) });

describe("versions", () => {
  it("reads and shows them", () => {
    expect(readVersion('{"version":"0.5.100"}')).toEqual({ version: "0.5.100" });
    expect(readVersion('{"version":"0.6.0","beta":2}')).toEqual({ version: "0.6.0", beta: 2 });
    expect(readVersion('{"version":"0.6.0","beta":"2"}')).toEqual({ version: "0.6.0" });
    for (const bad of ["", "null", "{}", '{"version":6}']) expect(readVersion(bad)).toBeNull();
    expect(versionLabel(v("0.6.0", 2))).toBe("0.6.0 beta 2");
    expect(versionLabel(v("0.5.100"))).toBe("0.5.100");
  });

  it("puts a version after its own betas, and numbers in order", () => {
    const inOrder = [v("0.5.99"), v("0.5.100"), v("0.6.0", 1), v("0.6.0", 2), v("0.6.0", 10), v("0.6.0"), v("0.6.1", 1)];
    expect([...inOrder].reverse().sort(compareVersions)).toEqual(inOrder);
    expect(compareVersions(v("0.6.0"), v("0.6.0"))).toBe(0);
    expect(compareVersions(v("0.6.0", 2), v("0.6.0", 2))).toBe(0);
  });

  it("restarts for a newer one, and for an older one only on the way back from a beta", () => {
    expect(worthRestarting(v("0.6.0", 1), v("0.5.100"))).toBe(true);
    expect(worthRestarting(v("0.6.0", 2), v("0.6.0", 1))).toBe(true);
    expect(worthRestarting(v("0.6.0"), v("0.6.0", 2))).toBe(true);
    expect(worthRestarting(v("0.5.100"), v("0.6.0", 2))).toBe(true);
    expect(worthRestarting(v("0.5.100"), v("0.5.100"))).toBe(false);
    expect(worthRestarting(v("0.5.99"), v("0.5.100"))).toBe(false);
    expect(worthRestarting(v("0.6.0", 1), v("0.6.0", 2))).toBe(false);
  });
});
