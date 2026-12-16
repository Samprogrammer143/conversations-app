// Finishing a server's sign-in on this PC from the address the browser ended on (a phone's browser
// can't reach this PC's localhost, where Codex waits for it). Only the address that sign-in said it
// would come back to is opened, once: never any other local service.

/** Where a sign-in comes back to (its redirect_uri), when it is a local http address; else null. */
export function expectedCallback(authorizationUrl: string): string | null {
  try {
    const back = new URL(authorizationUrl).searchParams.get("redirect_uri");
    if (!back) return null;
    const u = new URL(back);
    if (u.protocol !== "http:" || !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)) return null;
    return `${u.origin}${u.pathname}`;
  } catch {
    return null;
  }
}

/** Is the pasted address that sign-in's own way back (same origin and path)? */
export function isExpectedCallback(expected: string | null | undefined, pasted: string): boolean {
  if (!expected) return false;
  try {
    const u = new URL(pasted);
    return `${u.origin}${u.pathname}` === expected;
  } catch {
    return false;
  }
}

/** Opens the way back on this PC; only a 2xx or 3xx answer counts as finished. */
export async function openCallback(url: string, fetcher: typeof fetch = fetch, timeoutMs = 15_000): Promise<{ ok: boolean; err?: string }> {
  try {
    const res = await fetcher(url, { signal: AbortSignal.timeout(timeoutMs), redirect: "manual" });
    return res.status >= 200 && res.status < 400 ? { ok: true } : { ok: false, err: `The sign-in on this PC answered ${res.status}. Try Sign in again.` };
  } catch (e) {
    return { ok: false, err: `Nothing on this PC was waiting for that sign-in any more (${(e as Error).message}). Try Sign in again.` };
  }
}
