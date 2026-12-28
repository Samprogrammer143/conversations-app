// Whether this PC's clock is right: letting another PC in only takes requests from the last few
// minutes, so a wrong clock would make it fail without a word. GitHub's answers say the time.

/** Off by this much, the other PCs' requests look too old, or not made yet. */
export const CLOCK_WRONG_MS = 90_000;

/** GitHub's time less this PC's, in ms (null: nobody answered). Nothing about you is sent. */
export async function clockOff({ url = "https://api.github.com/", fetcher = fetch, now = Date.now }: { url?: string; fetcher?: typeof fetch; now?: () => number } = {}): Promise<number | null> {
  try {
    const before = now();
    const r = await fetcher(url, { method: "HEAD", headers: { "user-agent": "pigeon-setup" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
    const theirs = Date.parse(r.headers.get("date") ?? "");
    // (Said to the second: the middle of that second, and of the time it took.)
    return Number.isFinite(theirs) ? theirs + 500 - (before + now()) / 2 : null;
  } catch {
    return null;
  }
}
