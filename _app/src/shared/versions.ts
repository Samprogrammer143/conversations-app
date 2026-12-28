// Versions as the app compares and shows them. A beta is the version it will become, with a number of
// its own beside it (dist/app.json: "version": "0.6.0", "beta": 2) rather than inside it: the installed
// shells compare plain versions, and must go on understanding every one.

export interface Version {
  version: string;
  /** Which beta of it this is (none: the version itself). */
  beta?: number;
}

/** From dist/app.json; null when it names no version. */
export function readVersion(json: string): Version | null {
  try {
    const m = JSON.parse(json) as { version?: unknown; beta?: unknown };
    if (typeof m?.version !== "string" || !m.version) return null;
    return { version: m.version, ...(Number.isInteger(m.beta) && (m.beta as number) > 0 ? { beta: m.beta as number } : {}) };
  } catch {
    return null;
  }
}

/** "0.6.0", or "0.6.0 beta 2". */
export const versionLabel = (v: Version) => (v.beta ? `${v.version} beta ${v.beta}` : v.version);

/** Below zero when `a` is older. The version itself comes after all of its betas. */
export function compareVersions(a: Version, b: Version): number {
  const pa = a.version.split(".").map(Number);
  const pb = b.version.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return (a.beta ?? Infinity) === (b.beta ?? Infinity) ? 0 : (a.beta ?? Infinity) - (b.beta ?? Infinity);
}

/**
 * Whether `found` (what this PC's copy of the app holds now) is one to restart for. Newer ones always
 * are; an older one only on the way back from a beta (the updater moves a copy back for nothing else).
 */
export function worthRestarting(found: Version, running: Version): boolean {
  const d = compareVersions(found, running);
  return d > 0 || (d < 0 && !!running.beta && !found.beta);
}
