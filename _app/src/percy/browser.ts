// The built-in browser, as far as Percy's rules go: what a step on a page is, and how a list of them
// is put into words for you and for the check. What a ref stands for is read from the page by the app
// (never by a model) before anything is asked, and again right before it is done. No Electron in here.

/** Its name among the apps: on the page Permissions, in `Bounds.apps`, and when he is told what there is. */
export const BROWSER = "Browser";
/** At most this many steps are one thing he does. */
export const MOST_STEPS = 8;
/** How long a web address, and what he searches for, may be. */
export const URL_MAX = 2000;
export const QUERY_MAX = 300;

/** What a ref stood for when it was looked at: what it says, and what it is. */
export interface PageTarget {
  name: string;
  role: string;
  /** A password, code, card or file field. */
  secret: boolean;
  /** Where a click on it, or Enter in it, leads (""). */
  goes: string;
  /** The words on the buttons of the form it is in: Enter in a field sends that form. */
  form: string;
  /** Another site's page inside this one. */
  frame: boolean;
}
/** `on`: what it is done to. `answer`: what the page is told when the click makes it ask in a pop-up box, and `asks`: what it asked there the last time (read by the app). A key: what has the keyboard then (none: the page itself). */
export type PageStep =
  | { do: "click"; ref: string; on: PageTarget; answer?: string; asks?: string }
  | { do: "set"; ref: string; value: string | number | boolean; on: PageTarget }
  | { do: "type"; ref: string; text: string; on: PageTarget }
  | { do: "key"; keys: string; on?: PageTarget };
/** One thing he does on a page, complete: where, and each step with what it is done to. */
export interface PageDeed {
  url: string;
  title: string;
  steps: PageStep[];
}
/** A step as he gives it: the refs are his, what they stand for is not. */
export type AskedStep = { do: "click"; ref: string; answer?: string } | { do: "set"; ref: string; value: string | number | boolean } | { do: "type"; ref: string; text: string } | { do: "key"; keys: string };

const REF = /^ref_\d{1,6}$/;
/** His steps, if they are steps; otherwise why not. */
export function stepsOf(v: unknown): AskedStep[] | string {
  if (!Array.isArray(v) || !v.length) return "Which steps?";
  if (v.length > MOST_STEPS) return `At most ${MOST_STEPS} steps at a time.`;
  const out: AskedStep[] = [];
  for (const [i, x] of v.entries()) {
    const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const n = `Step ${i + 1}`;
    const ref = typeof o.ref === "string" ? o.ref.trim() : "";
    if (o.do !== "key" && !REF.test(ref)) return `${n} needs a ref from read_page or find_on_page (such as "ref_12").`;
    if (o.do === "click") {
      if (o.answer !== undefined && (typeof o.answer !== "string" || o.answer.length > 2000)) return `${n}: an answer is text, at most 2,000 letters.`;
      out.push({ do: "click", ref, ...(o.answer !== undefined ? { answer: o.answer as string } : {}) });
    }
    else if (o.do === "set") {
      if (typeof o.value !== "string" && typeof o.value !== "number" && typeof o.value !== "boolean") return `${n} needs a value.`;
      if (typeof o.value === "string" && o.value.length > 10_000) return `${n}: at most 10,000 letters.`;
      out.push({ do: "set", ref, value: o.value });
    } else if (o.do === "type") {
      if (typeof o.text !== "string" || !o.text || o.text.length > 10_000) return `${n} needs the text to type, at most 10,000 letters.`;
      out.push({ do: "type", ref, text: o.text });
    } else if (o.do === "key") {
      const keys = typeof o.keys === "string" ? o.keys.replace(/\s+/g, " ").trim() : "";
      if (!keys || keys.length > 100) return `${n} needs the keys to press (such as "Enter").`;
      // (A key before it could move the keyboard to something nobody has looked at.)
      if (pressesIt(keys) && keys.split(" ").some((k) => !pressesIt(k))) return `${n}: Enter or Space goes in a step of its own.`;
      out.push({ do: "key", keys });
    } else return `${n}: "do" is click, set, type or key.`;
  }
  return out;
}

/** "example.com", or the address as it is. */
export const siteOf = (url: string) => {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
};
const one = (s: string, max: number) => s.replace(/\s+/g, " ").trim().slice(0, max);
/** “Save” (button), or "the textbox" when it says nothing. */
export const targetWords = (t: PageTarget) => (t.name ? `“${one(t.name, 160)}” (${t.role})` : `the ${t.role}`);
/** A key that sets off what has the keyboard, as a click on it would. */
export const pressesIt = (keys: string) => /(^|[\s+])(enter|return|space)(\s|$)/i.test(keys);

function stepWords(s: PageStep, site: string): string {
  // (Where it leads is said when that is another site.)
  const leads = (t: PageTarget) => (t.goes && siteOf(t.goes) !== site ? `, which leads to ${siteOf(t.goes)}` : "");
  switch (s.do) {
    case "click":
      return `Click ${targetWords(s.on)}${leads(s.on)}${s.answer !== undefined ? `, and when the page then asks “${one(s.asks ?? "", 300)}”, answer ${JSON.stringify(s.answer)}` : ""}`;
    case "set":
      return `Set ${targetWords(s.on)} to ${typeof s.value === "boolean" ? (s.value ? "ticked" : "not ticked") : JSON.stringify(s.value)}`;
    case "type":
      return `Type into ${targetWords(s.on)}: ${JSON.stringify(s.text)}`;
    case "key":
      return `Press ${one(s.keys, 100)} ${s.on ? `in ${targetWords(s.on)}${pressesIt(s.keys) && s.on.form ? `, whose form has the buttons ${JSON.stringify(one(s.on.form, 200))}` : ""}${pressesIt(s.keys) ? leads(s.on) : ""}` : "on the page"}`;
  }
}
/** The card's title and what stands below it: the site, the page, and a line for each step. The check gets the same. */
export function pageWords(p: PageDeed): { title: string; details: string } {
  const site = siteOf(p.url);
  return { title: `In the browser, on ${site}`, details: [`Page: ${one(p.title, 160) || "no title"}`, one(p.url, 300), ...p.steps.map((s, i) => `${i + 1}. ${stepWords(s, site)}`)].join("\n") };
}
/** Is it one, as it was kept? (A card can wait for days, in a file.) */
export function pageOf(v: unknown): PageDeed | null {
  const o = (v && typeof v === "object" ? v : {}) as Partial<PageDeed>;
  const target = (t: unknown): t is PageTarget => !!t && typeof t === "object" && typeof (t as PageTarget).name === "string" && typeof (t as PageTarget).role === "string" && typeof (t as PageTarget).secret === "boolean" && typeof (t as PageTarget).goes === "string" && typeof (t as PageTarget).form === "string" && typeof (t as PageTarget).frame === "boolean";
  if (typeof o.url !== "string" || typeof o.title !== "string" || !Array.isArray(o.steps) || !o.steps.length || o.steps.length > MOST_STEPS) return null;
  const asked = stepsOf(o.steps);
  if (typeof asked === "string") return null;
  if (o.steps.some((s) => s.do === "click" && (s.answer === undefined) !== (typeof s.asks !== "string"))) return null;
  return o.steps.every((s) => (s.do === "key" ? s.on === undefined || target(s.on) : target(s.on))) ? (o as PageDeed) : null;
}

/** The words of what a step sets off: what is clicked, or what has the keyboard when Enter or Space is pressed (Enter in a field sends its form). null: it sets nothing off. */
export const setsOff = (s: PageStep): string | null => (s.do === "click" ? `${s.on.name} ${s.asks ?? ""}`.trim() : s.do === "key" && pressesIt(s.keys) && s.on ? `${s.on.name} ${s.on.form}` : null);
/** What the browser itself looks at before a step: the words of what it lands on, and where that leads. */
export const landsOn = (s: PageStep): { label: string; goes: string } => (s.do === "key" ? { label: setsOff(s) ?? "", goes: pressesIt(s.keys) ? (s.on?.goes ?? "") : "" } : { label: s.do === "click" ? setsOff(s)! : s.on.name, goes: s.do === "set" ? "" : s.on.goes });
/** What must be in your own words for it to be exactly what you asked for: what each step is done to, and what it types or presses. */
export const inWords = (p: PageDeed) => p.steps.map((s) => `${s.on ? s.on.name || s.on.role : ""} ${s.do === "set" ? (typeof s.value === "boolean" ? "" : s.value) : s.do === "type" ? s.text : s.do === "key" ? s.keys : (s.answer ?? "")}`).join(" ");

/** How he is told that the browser itself holds something back. */
export const KEPT = "The browser keeps that for the user to do themself";
/** The engine whose results page reads well as plain text: DuckDuckGo's page without scripts. */
export const SEARCH = "https://html.duckduckgo.com/html/?q=";
export const searchUrl = (query: string) => SEARCH + encodeURIComponent(query);
/** A website the user can sign in to in Pigeon's browser: a card under what he says. Its browser is that of the PC he runs on. */
export interface SiteOffer {
  url: string;
  /** "linear.app": what the card calls it, always the address's own. */
  site: string;
  pc: { id: string; name: string };
  /** They have opened it from the card. */
  opened?: boolean;
}
/** The page to sign in on, if there can be such a card for this address (what stands behind the page is left out); otherwise why not. */
export function signInPage(v: unknown): { url: string; site: string } | { no: string } {
  const at = addressOf(v);
  if (typeof at !== "string") return at;
  const u = new URL(at);
  if (u.username || u.password) return { no: "That address has a name or a password in it." };
  // (A sign-in in the open could be read on its way; on this PC itself there is no way.)
  if (u.protocol !== "https:" && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)) return { no: "That site isn't private (https), so nobody should sign in there." };
  return { url: u.origin + u.pathname, site: u.host.replace(/^www\./, "") };
}
/** A web address, as it will be opened; otherwise why not. */
export function addressOf(v: unknown): string | { no: string } {
  const t = typeof v === "string" ? v.trim() : "";
  if (!t || /\s/.test(t)) return { no: "Which address?" };
  const url = /^https?:\/\//i.test(t) ? t : /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(t) ? "" : `https://${t}`;
  try {
    if (!url || !/^https?:$/.test(new URL(url).protocol)) return { no: "Only http and https addresses can be opened." };
  } catch {
    return { no: "That is no web address." };
  }
  return url.length > URL_MAX ? { no: `An address of at most ${URL_MAX} letters.` } : url;
}
