// An app's mark in a list: its own logo, else its first letter on a quiet tile. The logos Pigeon
// knows are in the app; another app's comes from that app itself, once you look for it.

import { APP_LOGOS } from "./app-logos";
import { Icon } from "./Icon";

const key = (name: string) => name.toLowerCase().replace(/ \(claude\)$/, "").replace(/[^a-z0-9]+/g, "-");
/** "Google Calendar", or what it is called by hand ("supabase-studio"): the logo of the app it is of. */
function logoOf(name: string): string | undefined {
  const k = key(name);
  return APP_LOGOS[k] ?? Object.entries(APP_LOGOS).find(([id]) => k.startsWith(`${id}-`))?.[1];
}

/** Whose site it is, for the logos Pigeon knows. Only these very addresses: a site that merely sounds like one gets no logo of it. */
const SITES: Record<string, string> = { "airtable.com": "airtable", "app.asana.com": "asana", "asana.com": "asana", "app.brevo.com": "brevo", "brevo.com": "brevo", "canva.com": "canva", "figma.com": "figma", "mail.google.com": "gmail", "calendar.google.com": "google-calendar", "drive.google.com": "google-drive", "app.hubspot.com": "hubspot", "hubspot.com": "hubspot", "linear.app": "linear", "notion.so": "notion", "notion.com": "notion", "sentry.io": "sentry", "app.slack.com": "slack", "slack.com": "slack", "dashboard.stripe.com": "stripe", "stripe.com": "stripe", "supabase.com": "supabase", "app.todoist.com": "todoist", "todoist.com": "todoist", "vercel.com": "vercel", "github.com": "github" };
/** A website's mark: its app's logo, else a globe. */
export const SiteTile = ({ site }: { site: string }) => <AppTile name={Object.hasOwn(SITES, site) ? SITES[site] : "Browser"} />;

export function AppTile({ name, logo, size = 24 }: { name: string; logo?: string | null; size?: number }) {
  const at = { width: size, height: size, borderRadius: size > 32 ? 12 : undefined };
  const k = key(name);
  const sign = name === "Browser" ? "globe" : k === "github" ? "github" : null;
  if (sign) return <span className="app-tile" style={at} aria-hidden="true"><Icon name={sign} size={Math.round(size * 0.6)} /></span>;
  const picture = logoOf(name) ?? logo;
  return (
    <span className="app-tile" style={{ ...at, fontSize: Math.round(size * 0.5) }} aria-hidden="true">
      {picture ? <img src={picture} alt="" width={Math.round(size * 0.66)} height={Math.round(size * 0.66)} draggable={false} /> : (name.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase()}
    </span>
  );
}
