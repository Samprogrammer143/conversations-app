// Pushes to a phone whose app isn't connected, through Firebase (Google's own way to wake an
// Android app). What is pushed is sealed by the PC for that phone: neither this relay nor Google
// can read it. The Firebase service account is the relay's secret (never in the app):
//   npx wrangler secret put FCM_SERVICE_ACCOUNT < service-account.json
// Without it nothing is pushed, and everything else works as before.

export interface PushEnv {
  FCM_SERVICE_ACCOUNT?: string;
  /** (Tests) Another address than Google's. */
  FCM_URL?: string;
}
interface Account {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

const b64u = (b: ArrayBuffer | string) => {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : new Uint8Array(b);
  let s = "";
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

let access: { token: string; until: number; who: string } | null = null;

/** Google's access token for the service account, kept for as long as it lasts. */
async function accessToken(a: Account): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (access && access.who === a.client_email && access.until > now + 60) return access.token;
  const uri = a.token_uri || "https://oauth2.googleapis.com/token";
  const der = Uint8Array.from(atob(a.private_key.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const head = `${b64u(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64u(JSON.stringify({ iss: a.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: uri, iat: now, exp: now + 3600 }))}`;
  const jwt = `${head}.${b64u(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(head)))}`;
  const r = await fetch(uri, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }) });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  if (!r.ok || !j.access_token) throw new Error(`Google's sign-in said ${r.status}`);
  access = { token: j.access_token, until: now + (j.expires_in ?? 3600), who: a.client_email };
  return j.access_token;
}

export type Pushed = "ok" | "gone" | "failed";

export async function push(env: PushEnv, to: string, data: string, urgent: boolean, ttl = 86_400): Promise<Pushed> {
  if (!env.FCM_SERVICE_ACCOUNT) return "failed";
  try {
    const a = JSON.parse(env.FCM_SERVICE_ACCOUNT) as Account;
    const r = await fetch(`${env.FCM_URL || "https://fcm.googleapis.com"}/v1/projects/${a.project_id}/messages:send`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${await accessToken(a)}` },
      body: JSON.stringify({ message: { token: to, data: { d: data }, android: { priority: urgent ? "HIGH" : "NORMAL", ttl: `${ttl}s` } } }),
    });
    if (r.ok) return "ok";
    if (r.status === 401) access = null;
    const text = await r.text().catch(() => "");
    // (The app was taken off that phone, or it has a new address.)
    if (r.status === 404 || /UNREGISTERED|SENDER_ID_MISMATCH/.test(text)) return "gone";
    console.log(`push: Google said ${r.status}`);
    return "failed";
  } catch (e) {
    console.log(`push: ${(e as Error).message}`);
    return "failed";
  }
}
