// Google accounts in a workspace's built-in browser (Figma B5b): the ones you signed in to there,
// yourself, on Google's own page. They live in that workspace's browser profile only (its cookies),
// so a site offering Sign in with Google finds them; the app never sees a Google password. The
// list is read the way Chrome reads it (Google's account list for the profile's cookies).

import { session as electronSession, type Session } from "electron";

export interface GoogleAccount {
  email: string;
  name: string;
}

const LIST_URL = "https://accounts.google.com/ListAccounts?gpsia=1&source=ChromiumBrowser&json=standard";
export const GOOGLE_ADD_URL = "https://accounts.google.com/AddSession?continue=https%3A%2F%2Fmyaccount.google.com%2F";
const EMAIL = /^[^\s@"]{1,200}@[^\s@"]{1,200}\.[^\s@"]{2,40}$/;

export const browserSession = (workspaceId: string): Session => electronSession.fromPartition(`persist:browser-${workspaceId}`);

/** Google's sign-in cookies in this profile: none, and there's nothing to ask Google about. */
async function signedIn(ses: Session): Promise<boolean> {
  const cookies = await ses.cookies.get({ domain: "google.com" });
  return cookies.some((c) => /^(__Secure-[13]PSID|SID|SAPISID)$/.test(c.name));
}

/**
 * The accounts signed in, first one first (Google uses it unless you pick another), or null when
 * Google couldn't be asked. The answer's shape isn't documented: any entry holding an address and
 * a name counts.
 */
export async function googleAccounts(workspaceId: string): Promise<GoogleAccount[] | null> {
  const ses = browserSession(workspaceId);
  if (!(await signedIn(ses))) return [];
  try {
    const res = await ses.fetch(LIST_URL, { method: "POST", credentials: "include", signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    return parseAccountList(await res.text());
  } catch {
    return null;
  }
}

export function parseAccountList(text: string): GoogleAccount[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  const out: GoogleAccount[] = [];
  const walk = (v: unknown, depth: number) => {
    if (!Array.isArray(v) || depth > 4) return;
    const i = v.findIndex((x) => typeof x === "string" && EMAIL.test(x));
    // An account entry: ["gaia.l.a", 1, "Name", "email", photo, ..., valid at 9, id at 10, ..., signed out at 14].
    if (i > 0 && typeof v[i - 1] === "string" && v[0] === "gaia.l.a") {
      if (v[9] !== 0 && v[14] !== 1 && !out.some((a) => a.email === v[i])) out.push({ email: v[i] as string, name: String(v[i - 1]).slice(0, 100) });
      return;
    }
    for (const x of v) walk(x, depth + 1);
  };
  walk(data, 0);
  return out;
}

/** Signs this profile out of Google (every account: Google keeps them together). Other sites' sign-ins stay. */
export async function googleSignOut(workspaceId: string): Promise<void> {
  const ses = browserSession(workspaceId);
  // Google's own sites, in every country (google.com, google.co.uk, …), and YouTube, which shares the sign-in.
  const google = /(^|\.)(google\.[a-z]{2,3}(\.[a-z]{2})?|youtube\.com)$/;
  for (const c of await ses.cookies.get({})) {
    const host = (c.domain ?? "").replace(/^\./, "");
    if (!google.test(host)) continue;
    await ses.cookies.remove(`http${c.secure ? "s" : ""}://${host}${c.path ?? "/"}`, c.name).catch(() => {});
  }
  await ses.flushStorageData();
}
