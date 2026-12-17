import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { BrowserPreferences } from "../../shared/api";

export const DEFAULT_BROWSER_PREFERENCES: BrowserPreferences = {
  enabled: true,
  showForModels: false,
  chromeForClaude: true,
  savePasswords: true,
  signInForModels: true,
  helloFirst: true,
  keysToChats: true,
  helloToCopyKeys: true,
  readAnySite: true,
  actOnAuto: true,
  actOnAnySite: false,
  allowScripts: false,
  noRestrictions: false,
  sites: [],
};

const SETTINGS = ["enabled", "showForModels", "chromeForClaude", "savePasswords", "signInForModels", "helloFirst", "keysToChats", "helloToCopyKeys", "readAnySite", "actOnAuto", "actOnAnySite", "allowScripts", "noRestrictions"] as const;

export function browserOrigin(input: unknown): string | null {
  if (typeof input !== "string" || !input.trim() || input.length > 8000) return null;
  try {
    const address = new URL(input.trim());
    if (!["https:", "http:"].includes(address.protocol) || address.username || address.password) return null;
    return address.origin;
  } catch {
    return null;
  }
}

const PAYMENT_HOSTS = [
  "paypal.com", "checkout.stripe.com", "buy.stripe.com", "pay.google.com",
  "barclays.co.uk", "natwest.com", "lloydsbank.com", "hsbc.co.uk",
  "monzo.com", "starlingbank.com", "santander.co.uk", "chase.com",
];

export function isProtectedBrowserPage(url: string): boolean {
  if (!browserOrigin(url)) return true;
  const address = new URL(url);
  const hostname = address.hostname.replace(/\.$/, "");
  return PAYMENT_HOSTS.some((host) => hostname === host || hostname.endsWith("." + host));
}

export function browserSiteAccess(preferences: BrowserPreferences, url: string): "allow" | "block" | "ask" {
  if (isProtectedBrowserPage(url)) return "block";
  const origin = browserOrigin(url);
  return preferences.sites.find((site) => site.origin === origin)?.access ?? "ask";
}

export function readBrowserPreferences(dataDir: string): BrowserPreferences {
  const preferences: BrowserPreferences = { ...DEFAULT_BROWSER_PREFERENCES };
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, "browser.json"), "utf8"));
    for (const setting of SETTINGS) if (typeof saved[setting] === "boolean") preferences[setting] = saved[setting];
    const sites = new Map<string, "allow" | "block">();
    if (Array.isArray(saved.sites)) for (const site of saved.sites) {
      const origin = browserOrigin(site?.origin);
      if (origin && (site?.access === "allow" || site?.access === "block")) sites.set(origin, site.access);
    }
    preferences.sites = [...sites].map(([origin, access]) => ({ origin, access })).sort((a, b) => a.origin.localeCompare(b.origin));
  } catch (error) {
    // Missing settings are a new workspace. Unreadable settings fail closed for model access.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return { ...preferences, enabled: false };
  }
  return preferences;
}

export function updateBrowserPreferences(dataDir: string, change: unknown): BrowserPreferences {
  const preferences = readBrowserPreferences(dataDir);
  if (!change || typeof change !== "object") throw new Error("Invalid browser preference.");
  const patch = change as Record<string, unknown>;
  const setting = SETTINGS.find((key) => key === patch.setting);
  if (setting && typeof patch.value === "boolean") {
    preferences[setting] = patch.value;
  } else {
    const origin = browserOrigin(patch.site);
    if (!origin || (patch.access !== null && patch.access !== "allow" && patch.access !== "block"))
      throw new Error("Enter a full HTTP or HTTPS address.");
    if (patch.access === "allow" && isProtectedBrowserPage(origin)) throw new Error("Models cannot use this protected site.");
    preferences.sites = preferences.sites.filter((site) => site.origin !== origin);
    if (patch.access) preferences.sites.push({ origin, access: patch.access });
    preferences.sites.sort((a, b) => a.origin.localeCompare(b.origin));
  }
  const file = path.join(dataDir, "browser.json"), temporary = file + "." + randomUUID() + ".tmp";
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(temporary, JSON.stringify(preferences, null, 2));
  try {
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
  return preferences;
}
