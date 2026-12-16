// What the address bar and the pages may go to: web pages only.

/** Only web pages: no file:, javascript:, chrome:, data: and the like. */
export const isWebUrl = (u: string) => {
  try {
    return ["http:", "https:"].includes(new URL(u).protocol);
  } catch {
    return false;
  }
};

/** What was typed in the address bar: an address (with or without https://), or a search. */
export function addressFor(typed: string): string | null {
  const t = typed.trim();
  if (!t) return null;
  if (isWebUrl(t)) return t;
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^localhost:\d/i.test(t) && !/^[\w.-]+:\d+(\/|$)/.test(t)) return null; // another scheme: never
  // A host (with a dot, or localhost), maybe a port and a path: an address. localhost is plain http.
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/.*)?$/i.test(t)) return `http://${t}`;
  if (/^[^\s/]+\.[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(t)) return `https://${t}`;
  return `https://www.google.com/search?q=${encodeURIComponent(t)}`;
}
