// What the address bar and the pages may go to: web pages only.

/** Only web pages: no file:, javascript:, chrome:, data: and the like. */
export const isWebUrl = (u: string) => {
  try {
    return ["http:", "https:"].includes(new URL(u).protocol);
  } catch {
    return false;
  }
};

/** What a page may navigate to: the web, plus about:blank and its own blob: pages (sign-in popups, PDFs). */
export const isPageUrl = (u: string) => isWebUrl(u) || u === "about:blank" || u.startsWith("blob:http");
/** A frame inside a page may also be one the page wrote itself. */
export const isFrameUrl = (u: string) => isPageUrl(u) || u === "about:srcdoc" || u.startsWith("data:");

/** What was typed in the address bar: an address (with or without https://), or a search. */
export function addressFor(typed: string): string | null {
  const t = typed.trim();
  if (!t) return null;
  if (isWebUrl(t)) return t;
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^localhost:\d/i.test(t) && !/^[\w.-]+:\d+(\/|$)/.test(t)) return null; // another scheme: never
  // A host (with a dot, or localhost), maybe a port and a path: an address. localhost is plain http.
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/.*)?$/i.test(t)) return `http://${t}`;
  // A bare IP address (a router, a NAS): plain http, as other browsers do.
  if (/^(\d{1,3}\.){3}\d{1,3}(:\d+)?(\/\S*)?$/.test(t)) return `http://${t}`;
  if (/^[^\s/]+\.[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(t)) return `https://${t}`;
  return `https://www.google.com/search?q=${encodeURIComponent(t)}`;
}
