// The apps you can connect: the well-known ones Pigeon knows itself (their own servers, checked by
// hand), and everything in the public registry of MCP servers. An app's own server is told apart
// from one somebody else made for it; that is all Pigeon knows of those, and it says so.

import type { FoundApp } from "../../shared/connections";

export interface KnownApp {
  id: string;
  title: string;
  about: string;
  /** Its own server; none: it only lets apps it knows sign in. */
  url?: string;
  /** Another word people look for it by. */
  also?: string[];
  /** Two things to ask once it's connected. */
  ask: [string, string];
  /** What its program is called on a PC. */
  program?: RegExp;
}
export const KNOWN: KnownApp[] = [
  { id: "figma", title: "Figma", about: "Read and draw in your designs", url: "https://mcp.figma.com/mcp", ask: ["What’s in my latest Figma file?", "Build this screen from my Figma design"], program: /^figma$/i },
  { id: "slack", title: "Slack", about: "Read channels and write messages", ask: ["What did I miss in Slack today?", "Draft a Slack update about this chat"], program: /^slack$/i },
  { id: "gmail", title: "Gmail", about: "Read, search and draft your email", also: ["google", "email", "mail"], ask: ["Which emails still need an answer?", "Draft a reply to the last one"] },
  { id: "google-calendar", title: "Google Calendar", about: "Your events and free time", also: ["calendar"], ask: ["What’s on my calendar this week?", "Find an hour for this on Thursday"] },
  { id: "google-drive", title: "Google Drive", about: "Find and read your files", also: ["docs", "sheets"], ask: ["Find my newest budget in Drive", "Sum up the last document I opened"], program: /^google drive$/i },
  { id: "notion", title: "Notion", about: "Read and write your pages and databases", url: "https://mcp.notion.com/mcp", ask: ["Find my latest notes in Notion", "Turn this chat into a Notion page"], program: /^notion$/i },
  { id: "linear", title: "Linear", about: "See and update your issues", url: "https://mcp.linear.app/mcp", ask: ["What’s assigned to me in Linear?", "Make an issue from this chat"], program: /^linear$/i },
  { id: "todoist", title: "Todoist", about: "See and add tasks", url: "https://ai.todoist.net/mcp", also: ["to-do", "todo"], ask: ["What’s due today?", "Add a task for this"], program: /^todoist$/i },
  { id: "github", title: "GitHub", about: "Issues, pull requests and code", ask: ["Which pull requests wait for me?", "Open an issue about this"], program: /^github desktop$/i },
  { id: "stripe", title: "Stripe", about: "Look up payments and customers", url: "https://mcp.stripe.com", ask: ["How were payments this week?", "Which payments failed today?"] },
  { id: "airtable", title: "Airtable", about: "Read and update your tables", url: "https://mcp.airtable.com/mcp", ask: ["What’s in my newest Airtable base?", "Add this to my table"], program: /^airtable$/i },
  { id: "supabase", title: "Supabase", about: "Your databases and projects", url: "https://mcp.supabase.com/mcp", ask: ["Which tables do I have in Supabase?", "Look for problems in my database"] },
  { id: "vercel", title: "Vercel", about: "Your sites and deployments", url: "https://mcp.vercel.com", ask: ["Did my last deployment work?", "Why did the build fail?"] },
  { id: "sentry", title: "Sentry", about: "Errors in your apps", url: "https://mcp.sentry.dev/mcp", ask: ["What broke in the last day?", "Fix the newest Sentry error"] },
  { id: "posthog", title: "PostHog", about: "How people use your product", url: "https://mcp.posthog.com/mcp", ask: ["How many people came by this week?", "Where do people drop off?"] },
  { id: "canva", title: "Canva", about: "Find and make designs", url: "https://mcp.canva.com/mcp", ask: ["Find my newest Canva design", "Make a post about this"], program: /^canva$/i },
  { id: "jira", title: "Jira and Confluence", about: "Your issues and pages", url: "https://mcp.atlassian.com/v1/mcp", also: ["atlassian"], ask: ["What’s assigned to me in Jira?", "Make a ticket from this chat"] },
  { id: "asana", title: "Asana", about: "Your tasks and projects", ask: ["What’s due this week in Asana?", "Add a task for this"], program: /^asana$/i },
  { id: "hubspot", title: "HubSpot", about: "Your contacts and deals", also: ["crm"], ask: ["Which deals are open?", "Find this customer in HubSpot"] },
  { id: "brevo", title: "Brevo", about: "Your contacts and campaigns", url: "https://mcp.brevo.com/v1/brevo/mcp", ask: ["How did my last campaign do?", "Draft a newsletter about this"] },
];
/** Shown first when nothing on this PC says otherwise. */
const POPULAR = ["gmail", "google-calendar", "notion", "slack", "figma", "google-drive", "todoist", "airtable", "stripe", "linear"];
/** (In the public registry with a web address, December 2026; rounded down.) */
export const COUNT = 15_000;

const REGISTRY = "https://registry.modelcontextprotocol.io/v0/servers";
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const bare = (s: string) => norm(s.replace(/\b(mcp|server|official|connector|remote|the)\b/gi, " "));

/** What is needed to connect one, kept here: the window only names it. */
export interface Source {
  title: string;
  url: string;
  by: "app" | "community";
  from: string | null;
  icon?: string;
  keys: { name: string; label: string; before: string }[];
}
interface RegistryServer {
  name?: unknown;
  title?: unknown;
  description?: unknown;
  icons?: { src?: unknown }[];
  remotes?: { type?: unknown; url?: unknown; headers?: { name?: unknown; description?: unknown; value?: unknown; isRequired?: unknown; isSecret?: unknown }[] }[];
}

/** "com.stripe/mcp" → "stripe.com" (the registry only gives a domain's name to who owns it). */
const domainOf = (name: string) => name.split("/")[0].split(".").reverse().join(".");
const inside = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

export function fromRegistry(raw: unknown): { found: FoundApp; source: Source } | null {
  const s = (raw as { server?: RegistryServer } | null)?.server;
  if (!s || typeof s.name !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(s.name)) return null;
  const remote = (Array.isArray(s.remotes) ? s.remotes : []).find((r) => r?.type === "streamable-http" && typeof r.url === "string" && /^https:\/\/[^\s{}#]+$/.test(r.url));
  if (!remote) return null;
  const url = remote.url as string;
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }
  const headers = (Array.isArray(remote.headers) ? remote.headers : []).filter((h) => h && typeof h.name === "string" && /^[A-Za-z][\w-]{0,60}$/.test(h.name) && h.isRequired === true);
  const domain = domainOf(s.name);
  const github = /^github\.io$|\.github\.io$/.test(domain) || s.name.startsWith("io.github.");
  const words = s.name.split("/")[1].replace(/[-_.]+/g, " ");
  const title = (typeof s.title === "string" && s.title.trim() ? s.title.trim() : words.replace(/^./, (c) => c.toUpperCase())).replace(/\s+/g, " ").slice(0, 60);
  // Its own: the domain's owner put it there, it runs there, and it is called what the domain is.
  const label = domain.split(".").slice(-2)[0] ?? "";
  const known = KNOWN.find((k) => bare(title) === norm(k.title) || norm(label) === norm(k.title));
  const own = !github && inside(host, domain) && norm(label).length > 2 && bare(title).startsWith(norm(label)) && (!known?.url || inside(new URL(known.url).hostname, domain));
  const from = github ? `${s.name.split("/")[0].slice("io.github.".length)} on GitHub` : domain;
  const keys = headers.filter((h) => typeof h.value !== "string" || /\{[^}]+\}/.test(h.value)).map((h) => ({ name: h.name as string, label: /^authorization$/i.test(h.name as string) ? "Key" : (h.name as string).replace(/^x-/i, "").replace(/-/g, " "), before: typeof h.value === "string" ? h.value.slice(0, h.value.indexOf("{")) : /^authorization$/i.test(h.name as string) ? "Bearer " : "" }));
  const icon = (Array.isArray(s.icons) ? s.icons : []).map((i) => i?.src).find((x): x is string => typeof x === "string" && /^https:\/\//.test(x));
  const about = typeof s.description === "string" ? s.description.replace(/\s+/g, " ").trim().slice(0, 140) : "";
  return {
    found: { id: `r:${s.name}`, title, about, logo: null, by: own ? "app" : "community", from, keys: keys.map(({ name, label }) => ({ name, label })) },
    source: { title, url, by: own ? "app" : "community", from, icon, keys },
  };
}

export const knownFound = (k: KnownApp): FoundApp => ({ id: k.id, title: k.title, about: k.about, logo: null, by: "app", from: null, keys: [] });

/** The known app a server is of, by where it is. */
export function knownAt(url: string): KnownApp | undefined {
  try {
    const u = new URL(url);
    return KNOWN.find((k) => k.url && new URL(k.url).hostname === u.hostname);
  } catch {
    return undefined;
  }
}
export const knownNamed = (title: string) => KNOWN.find((k) => norm(k.title) === norm(title) || k.id === title.toLowerCase());

export class Catalogue {
  /** What the window may ask to connect: only what a search here found. */
  private sources = new Map<string, Source>();
  private kept = new Map<string, { at: number; found: FoundApp[] }>();
  constructor(private d: { fetch?: typeof fetch; now?: () => number; registry?: string } = {}) {}

  source(id: string): Source | null {
    return this.sources.get(id) ?? null;
  }

  suggest(connected: (k: KnownApp) => boolean, programs: string[]): FoundApp[] {
    const left = KNOWN.filter((k) => !connected(k));
    const here = left.filter((k) => k.program && programs.some((p) => k.program!.test(p)));
    const rest = POPULAR.flatMap((id) => left.filter((k) => k.id === id && !here.includes(k)));
    return [...here, ...rest].slice(0, 5).map(knownFound);
  }

  /** `offline`: only what Pigeon knows itself could be looked through. */
  async search(text: string): Promise<{ found: FoundApp[]; offline: boolean }> {
    const q = text.replace(/\s+/g, " ").trim().slice(0, 60);
    const n = norm(q);
    if (!n) return { found: [], offline: false };
    const known = KNOWN.filter((k) => norm(k.title).includes(n) || (n.length > 2 && k.also?.some((a) => norm(a).startsWith(n)))).map(knownFound);
    const now = (this.d.now ?? Date.now)();
    const had = this.kept.get(n);
    if (had && now - had.at < 10 * 60_000) return { found: [...known, ...had.found], offline: false };
    let list: unknown[] = [];
    try {
      // (Its names have dashes where people write spaces.)
      const u = new URL(this.d.registry ?? REGISTRY);
      u.searchParams.set("search", q.toLowerCase().replace(/ /g, "-"));
      u.searchParams.set("version", "latest");
      u.searchParams.set("limit", "100");
      const r = await (this.d.fetch ?? fetch)(u, { signal: AbortSignal.timeout(10_000), redirect: "error" });
      if (!r.ok) throw new Error(String(r.status));
      const j = (await r.json()) as { servers?: unknown };
      if (Array.isArray(j.servers)) list = j.servers;
    } catch {
      return { found: known, offline: true };
    }
    const seen = new Set<string>(KNOWN.flatMap((k) => (k.url ? [k.url] : [])));
    const titles = new Set(known.map((k) => norm(k.title)));
    const found: FoundApp[] = [];
    for (const raw of list) {
      const x = fromRegistry(raw);
      if (!x || seen.has(x.source.url) || (x.found.by === "app" && titles.has(bare(x.found.title)))) continue;
      seen.add(x.source.url);
      // (Somebody's own server that merely mentions the name isn't that app's.)
      if (x.found.by === "app" && !norm(x.found.from ?? "").includes(n)) x.found.by = x.source.by = "community";
      this.sources.set(x.found.id, x.source);
      found.push(x.found);
    }
    const rank = (f: FoundApp) => (f.by === "app" ? 0 : 10) + (norm(f.title) === n ? 0 : norm(f.title).startsWith(n) ? 1 : 2);
    found.sort((a, b) => rank(a) - rank(b));
    const best = [...found.filter((f) => f.by === "app").slice(0, 8), ...found.filter((f) => f.by === "community").slice(0, 20)];
    if (this.kept.size > 100) this.kept.clear();
    this.kept.set(n, { at: now, found: best });
    return { found: [...known, ...best], offline: false };
  }
}
