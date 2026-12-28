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
