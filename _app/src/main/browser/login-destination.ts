import { parse } from "tldts";

// This policy applies to the destination of a form, never to selecting a vault
// entry or authorising a site. Those comparisons must still use exact origins.
function site(url: URL): string | null {
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
      url.hostname.length > 253 || url.hostname.split(".").some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  const host = parse(url.hostname, { allowPrivateDomains: true, extractHostname: false, validateHostname: true });
  return !host.isIp && (host.isIcann || host.isPrivate) ? host.domain : null;
}

export function allowedLoginPosts(origin: string, posts: string[]): boolean {
  if (!Array.isArray(posts) || posts.length > 100) return false;
  if (!posts.length) return true; // No native POST (e.g. a script-only username step).
  try {
    const page = new URL(origin);
    const domain = site(page);
    return page.origin === origin && !!domain && posts.every((href) => {
      const dest = new URL(href);
      return dest.href === href && site(dest) === domain;
    });
  } catch { return false; }
}

// Shared by both isolated-world scripts. Keep the actual form, associated
// submitters (including external and image buttons) and their resolved URLs
// together. Only the URLs and a document-local handle leave this world.
export const LOGIN_PLAN = String.raw`
  const planFor = (form, user, pw) => {
    const attr = (el, key) => Element.prototype.getAttribute.call(el, key);
    const snapshot = () => {
      if ([user, pw].some(f => f && (!f.isConnected || f.ownerDocument !== document ||
          f.form !== form || (!form && f.hasAttribute("form"))))) return null;
      if (!form) return { buttons: [], actions: [] };
      if (!form.isConnected || form.ownerDocument !== document) return null;
      const buttons = [...document.querySelectorAll("button,input[type=submit],input[type=image]")].filter(b => b.form === form);
      if (buttons.length >= 100) return null;
      const actions = [];
      for (const button of [null, ...buttons]) {
        const get = name => (button && attr(button, "form" + name)) ?? attr(form, name);
        const target = get("target") ?? document.querySelector("base[target]")?.target;
        if (target != null && target.toLowerCase() !== "_self") return null;
        const action = get("action");
        const method = get("method");
        // Script-only sign-ins may omit both. Never put a named password in a GET.
        if (action === null && method === null && !pw?.name) { actions.push(null); continue; }
        if (method?.toLowerCase() !== "post") return null;
        try {
          if (action && (/[\\\x00-\x20\x7f]|%(?![0-9a-f]{2})/i.test(action) || /^(?:[a-z][a-z\d+.\-]*:|\/\/)/i.test(action) &&
              !/^(?:https:)?\/\/[^\/:@?#%]+(?::443)?(?:[/?#]|$)/i.test(action))) return null;
          const url = new URL(action || location.href, document.baseURI);
          if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
          url.hash = "";
          actions.push(url.href);
        } catch { return null; }
      }
      return { buttons, actions };
    };
    const first = snapshot();
    if (!first) return null;
    const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    const page = location.href;
    const valid = () => {
      const now = snapshot();
      return page === location.href && now && same(first.buttons, now.buttons) && same(first.actions, now.actions);
    };
    let blocked = false;
    const watch = () => {
      const field = pw || user;
      const active = e => e.target === field.form && field.value && (!pw || field.value === window.__cvFilled);
      const check = e => {
        if (e.defaultPrevented || !active(e)) return;
        const index = e.submitter ? first.buttons.indexOf(e.submitter) + 1 : 0;
        if (!valid() || (e.submitter && !index)) {
          blocked = true;
          e.preventDefault();
        } else if (!first.actions[index]) e.preventDefault();
      };
      window.addEventListener("submit", check, true);
      window.addEventListener("submit", check);
      // Native submit() skips submit events. Also strip the data if an
      // onsubmit handler changed the form while the browser was sending it.
      window.addEventListener("formdata", e => {
        if (active(e) && !valid()) {
          blocked = true;
          for (const name of [...e.formData.keys()]) e.formData.delete(name);
        }
      }, true);
    };
    return { valid, watch, blocked: () => blocked, buttons: first.buttons, posts: [...new Set(first.actions.filter(Boolean))] };
  };
`;
